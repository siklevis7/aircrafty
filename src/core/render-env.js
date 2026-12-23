// Physically based outdoor environment: a procedural gradient sky rendered into
// cube maps that serve as both the visible background and the reflection/IBL source.
import * as THREE from 'three';

// Linear-light colours. `horizon` is also the fog colour, so the apron melts into the sky without a seam.
// `ambient` tints the reflection/IBL copy: closer to neutral than the visible sky, so shade on white
// paint and concrete reads grey, not blue.
const PRESETS = {
  day: { zenith: [0.085, 0.235, 0.56], mid: [0.27, 0.5, 0.82], horizon: [0.68, 0.8, 0.9], glow: [1.0, 0.93, 0.8], glowK: 0.35, ground: '#8f8e8a', desat: 0.62 },
  dusk: { zenith: [0.006, 0.012, 0.032], mid: [0.016, 0.031, 0.07], horizon: [0.055, 0.08, 0.125], glow: [0.5, 0.26, 0.14], glowK: 0.3, ground: '#24272c', desat: 0.35, elevation: 1 },
};

export const horizonColor = (key) => new THREE.Color(...PRESETS[key].horizon);

const SKY_VERT = 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const SKY_FRAG = `
varying vec3 vDir;
uniform vec3 zenith, mid, horizon, glow, sunDir;
uniform float glowK, desat;
void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 c = mix(horizon, mid, smoothstep(0.0, 0.28, h));
  c = mix(c, zenith, smoothstep(0.16, 1.0, h));
  float s = max(dot(d, sunDir), 0.0);
  c += glow * glowK * (pow(s, 6.0) * 0.35 + pow(s, 60.0)) * smoothstep(0.0, 0.12, h);
  c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), desat);
  gl_FragColor = vec4(c, 1.0);
}`;

/**
 * Build PMREM environment maps for a sun direction.
 * Returns { day: { env, bg }, dusk: { env, bg } }: env = PMREM texture for scene.environment,
 * bg = a crisp 512 px half-float cube texture for scene.background (the 256 px PMREM would band).
 */
export function createSkyEnvironments(renderer, sunDir) {
  // Built lazily: the blue-hour sky is only rendered the first time the dark theme needs it.
  const cache = {};
  const out = {};
  for (const key of Object.keys(PRESETS)) {
    Object.defineProperty(out, key, { enumerable: true, get: () => (cache[key] ||= buildSky(renderer, sunDir, PRESETS[key])) });
  }
  return out;
}

function buildSky(renderer, sunDir, p) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  const dir = sunDir.clone().normalize();
  if (p.elevation !== undefined) {
    const az = Math.atan2(dir.z, dir.x), el = THREE.MathUtils.degToRad(p.elevation);
    dir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  }
  const v = (c) => ({ value: new THREE.Vector3(...c) });
  const mat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, toneMapped: false,
    uniforms: { zenith: v(p.zenith), mid: v(p.mid), horizon: v(p.horizon), glow: v(p.glow), sunDir: { value: dir }, glowK: { value: p.glowK }, desat: { value: 0 } },
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(50, 64, 48), mat);
  scene.add(sky);
  // the visible background: a crisp half-float cube
  const cubeRT = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType, generateMipmaps: false });
  new THREE.CubeCamera(0.1, 100, cubeRT).update(renderer, scene);
  // A large ground disc below the horizon so reflections of the lower hemisphere read as apron, not void.
  const ground = new THREE.Mesh(new THREE.CircleGeometry(40, 48), new THREE.MeshBasicMaterial({ color: p.ground }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -1.5;
  scene.add(ground);
  mat.uniforms.desat.value = p.desat;
  const env = pmrem.fromScene(scene, 0, 0.1, 100).texture;
  sky.geometry.dispose(); mat.dispose();
  ground.geometry.dispose(); ground.material.dispose();
  pmrem.dispose();
  return { env, bg: cubeRT.texture };
}
