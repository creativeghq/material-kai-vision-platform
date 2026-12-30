// GENERATED MIRROR of src/modules/creative-studio/videoModel.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

/** The 3D subject of a template video: a tile as a real-size slab, or a product's own GLB. Drawn by the preview and the renderer alike. */

export interface VideoModel {
  kind: 'slab' | 'glb';
  url: string;
  /** Slab only: real size in metres. */
  w?: number;
  h?: number;
  gloss?: boolean;
  colour?: string;
}

export const VIDEO_THREE_VERSION = '0.187.0';
export const VIDEO_THREE_URL = `https://cdn.jsdelivr.net/npm/three@${VIDEO_THREE_VERSION}/`;
export const VIDEO_DRACO_URL = `${VIDEO_THREE_URL}examples/jsm/libs/draco/gltf/`;

export function cleanVideoModel(raw: unknown): VideoModel | null {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (typeof from.url !== 'string' || !from.url) return null;
  if (from.kind === 'glb') return { kind: 'glb', url: from.url };
  const [w, h] = [Number(from.w), Number(from.h)];
  if (from.kind !== 'slab' || !(w > 0 && w <= 5) || !(h > 0 && h <= 5)) return null;
  return { kind: 'slab', url: from.url, w, h, gloss: from.gloss === true, ...(typeof from.colour === 'string' ? { colour: from.colour } : {}) };
}

export interface VideoShot {
  node: unknown;
  draw: (turn: number, close: number) => void;
  dispose: () => void;
}

/** three.js reaches the engine as a parameter, because Deno and the renderer's page load it differently. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
export interface VideoModelKit {
  THREE: Loose;
  GLTFLoader: Loose;
  MeshoptDecoder: Loose;
  DRACOLoader: Loose;
  RoomEnvironment: Loose;
  unstatedMetal: (def: undefined, material: Loose) => boolean;
}

export async function mountVideoModel(kit: VideoModelKit, model: VideoModel, width: number, height: number, sharpness: number, dracoUrl: string): Promise<VideoShot> {
  const { THREE } = kit;
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  const dispose = () => { renderer.dispose(); renderer.forceContextLoss(); };
  try {
    renderer.setPixelRatio(sharpness);
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.VSMShadowMap;
    // Keeps a product's colour true; a film curve would shift it.
    renderer.toneMapping = THREE.NeutralToneMapping;

    const world = new THREE.Scene();
    const studio = new THREE.PMREMGenerator(renderer);
    world.environment = studio.fromScene(new kit.RoomEnvironment(), 0.04).texture;
    world.environmentIntensity = 0.62;
    const subject = new THREE.Group();
    world.add(subject);

    if (model.kind === 'slab') {
      const [w, h] = [Math.min(model.w ?? 1, model.h ?? 1), Math.max(model.w ?? 1, model.h ?? 1)];
      const loader = new THREE.TextureLoader();
      loader.setCrossOrigin('anonymous');
      const face = await loader.loadAsync(model.url);
      face.colorSpace = THREE.SRGBColorSpace;
      face.anisotropy = renderer.capabilities.getMaxAnisotropy();
      if (face.image.width > face.image.height && h > w) { face.center.set(0.5, 0.5); face.rotation = Math.PI / 2; }
      const pixel = face.image.ownerDocument.createElement('canvas');
      pixel.width = 1;
      pixel.height = 1;
      const ink = pixel.getContext('2d');
      ink.imageSmoothingQuality = 'high';
      ink.drawImage(face.image, 0, 0, 1, 1);
      const [r, g, b] = ink.getImageData(0, 0, 1, 1).data;
      const rough = model.gloss ? 0.16 : 0.72;
      const body = new THREE.MeshStandardMaterial({ color: new THREE.Color(`rgb(${r},${g},${b})`), roughness: 0.85 });
      const front = new THREE.MeshStandardMaterial({ map: face, roughness: rough });
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w, h, Math.max(0.009, h * 0.012)), [body, body, body, body, front, body]);
      slab.position.y = h / 2;
      subject.add(slab);
    } else {
      const loader = new kit.GLTFLoader();
      loader.setMeshoptDecoder(kit.MeshoptDecoder);
      const draco = new kit.DRACOLoader().setDecoderPath(dracoUrl);
      loader.setDRACOLoader(draco);
      const gltf = await loader.loadAsync(model.url).finally(() => draco.dispose());
      const defs = gltf.parser.json.materials ?? [];
      gltf.scene.traverse((o: Loose) => {
        for (const m of o.isMesh ? [o.material].flat() : []) {
          const index = gltf.parser.associations.get(m)?.materials;
          if (kit.unstatedMetal(index === undefined ? undefined : defs[index], m)) m.metalness = 0;
        }
      });
      subject.add(gltf.scene);
    }

    const box = new THREE.Box3().setFromObject(subject);
    if (box.isEmpty()) throw new Error('The 3D model has nothing to draw.');
    const size = box.getSize(new THREE.Vector3());
    const middle = box.getCenter(new THREE.Vector3());
    for (const child of subject.children) child.position.sub(new THREE.Vector3(middle.x, box.min.y, middle.z));
    subject.traverse((o: Loose) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    const reach = Math.hypot(size.x, size.z);
    const span = Math.max(size.y, reach);

    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(-span * 1.7, span * 1.9, span * 1.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.radius = 9;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = span * 0.004;
    Object.assign(key.shadow.camera, { left: -span * 1.6, right: span * 1.6, top: span * 1.6, bottom: -span * 1.6, near: span * 0.1, far: span * 7 });
    world.add(key);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(span * 30, span * 30), new THREE.ShadowMaterial({ opacity: 0.26 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    world.add(floor);

    const camera = new THREE.PerspectiveCamera(26, width / height, span * 0.02, span * 60);
    const half = Math.tan((camera.fov * Math.PI) / 360);
    const far = Math.max(size.y / (0.56 * 2 * half), reach / (0.78 * 2 * half * camera.aspect)) + reach / 2;
    const slab = model.kind === 'slab';
    const near = slab ? Math.max(0.42 * far, reach * 0.8) : 0.68 * far;
    const mix = (a: number, b: number, p: number) => a + (b - a) * p;

    const draw = (turn: number, close: number) => {
      subject.rotation.y = slab ? mix(-0.78, 0.62, turn) : -0.5 + turn * Math.PI * 2;
      const distance = mix(far, near, close);
      const rise = mix(0.17, slab ? 0.24 : 0.2, close);
      const aim = size.y * mix(0.5, slab ? 0.62 : 0.5, close);
      const aside = slab ? 0.62 * close : 0;
      camera.position.set(Math.sin(aside) * distance, aim + Math.sin(rise) * distance, Math.cos(aside) * Math.cos(rise) * distance);
      camera.lookAt(0, aim, 0);
      camera.setViewOffset(width, height, 0, -height * mix(0.1, 0, close), width, height);
      renderer.render(world, camera);
    };
    renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
    draw(0, 0);
    return { node: renderer.domElement, draw, dispose };
  } catch (e) {
    dispose();
    throw e;
  }
}
