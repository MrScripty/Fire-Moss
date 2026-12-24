/**
 * Draws 3D models. One WebGL context renders every model on the board and the
 * result is copied to each item's own canvas, because browsers only allow a
 * handful of contexts per page. Nothing is drawn unless something changed.
 */
import {
  AmbientLight,
  Box3,
  DirectionalLight,
  Group,
  LoadingManager,
  Mesh,
  MeshStandardMaterial,
  PMREMGenerator,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
  type Object3D,
  type Texture,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import type { ModelFormat } from '../board/items';
import type { Point } from '../canvas/geometry';
import { cameraAt, FIELD_OF_VIEW, type ModelBounds, type ModelView, type Vector } from './view';

const MAX_PIXELS = 2048;

let shared: { renderer: WebGLRenderer; environment: Texture } | undefined;

function getRenderer() {
  if (!shared) {
    const renderer = new WebGLRenderer({ antialias: true, alpha: true });
    const generator = new PMREMGenerator(renderer);
    const environment = generator.fromScene(new RoomEnvironment(), 0.04).texture;
    generator.dispose();
    shared = { renderer, environment };
  }
  return shared;
}

export class ModelScene {
  #scene = new Scene();
  #camera = new PerspectiveCamera(FIELD_OF_VIEW);
  #radius: number;
  readonly bounds: ModelBounds;

  private constructor(model: Object3D) {
    const bounds = new Box3().setFromObject(model).getBoundingSphere(new Sphere());
    this.#radius = bounds.radius || 1;
    const { x, y, z } = bounds.center;
    this.bounds = { center: { x, y, z }, radius: this.#radius };
    const centred = new Group();
    centred.add(model);
    centred.position.copy(bounds.center).negate();
    const key = new DirectionalLight(0xffffff, 1.5);
    key.position.set(1, 2, 3);
    this.#scene.add(centred, key, new AmbientLight(0xffffff, 0.3));
    this.#scene.environment = getRenderer().environment;
  }

  /** Of the sphere around the model, in its own units. */
  get radius(): number {
    return this.#radius;
  }

  /** Rejects when the file is damaged or uses an unsupported extension. */
  static async load(data: ArrayBuffer, format: ModelFormat): Promise<ModelScene> {
    return new ModelScene(await parse(data, format));
  }

  render(canvas: HTMLCanvasElement, width: number, height: number, view: ModelView): void {
    // Shrunk in both directions alike, or the picture would be distorted.
    const scale = Math.min(1, MAX_PIXELS / width, MAX_PIXELS / height);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const { renderer } = getRenderer();
    renderer.setSize(w, h, false);
    this.#aim(view, w / h);
    renderer.render(this.#scene, this.#camera);

    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')?.drawImage(renderer.domElement, 0, 0);
  }

  #aim(view: ModelView, aspect: number): void {
    const { x, y, z, length } = cameraAt(view, this.#radius, aspect);
    this.#camera.position.set(x, y, z);
    this.#camera.lookAt(0, 0, 0);
    this.#camera.aspect = aspect;
    this.#camera.near = length / 100;
    this.#camera.far = length + this.#radius * 10;
    this.#camera.updateProjectionMatrix();
    this.#camera.updateMatrixWorld();
    this.#scene.updateMatrixWorld();
  }

  /** The point of the model that is seen at a place in the picture, from 0 to 1. */
  pick(at: Point, view: ModelView, aspect: number): Vector | null {
    this.#aim(view, aspect);
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(at.x * 2 - 1, 1 - at.y * 2), this.#camera);
    const [hit] = ray.intersectObject(this.#scene, true);
    if (!hit) return null;
    const { center } = this.bounds;
    const { x, y, z } = hit.point;
    return { x: x + center.x, y: y + center.y, z: z + center.z };
  }

  /** Whether a part of the model is in front of the spot. */
  hides(spot: Vector, view: ModelView, aspect: number): boolean {
    this.#aim(view, aspect);
    const { center, radius } = this.bounds;
    const from = this.#camera.position.clone();
    const towards = new Vector3(spot.x - center.x, spot.y - center.y, spot.z - center.z).sub(from);
    // Short of the spot itself, which lies on the surface.
    const reach = towards.length() - radius * 0.01;
    if (reach <= 0) return false;
    const ray = new Raycaster(from, towards.normalize(), 0, reach);
    return ray.intersectObject(this.#scene, true).length > 0;
  }

  dispose(): void {
    this.#scene.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      object.geometry.dispose();
      const materials: Material[] = Array.isArray(object.material)
        ? object.material
        : [object.material];
      for (const material of materials) {
        for (const value of Object.values(material)) {
          if (value && typeof value === 'object' && 'isTexture' in value) {
            (value as Texture).dispose();
          }
        }
        material.dispose();
      }
    });
  }
}

async function parse(data: ArrayBuffer, format: ModelFormat): Promise<Object3D> {
  switch (format) {
    case 'glb': {
      // A shared model must not make viewers' browsers contact other sites.
      const manager = new LoadingManager();
      manager.setURLModifier((url) => (/^(blob|data):/.test(url) ? url : 'data:,'));
      const gltf = await new GLTFLoader(manager).parseAsync(data, '');
      return gltf.scene;
    }
    case 'stl':
      return new Mesh(new STLLoader().parse(data), defaultMaterial());
    case 'obj': {
      const model = new OBJLoader().parse(new TextDecoder().decode(data));
      model.traverse((object) => {
        if (object instanceof Mesh) object.material = defaultMaterial();
      });
      return model;
    }
  }
}

function defaultMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: 0x9aa88f, roughness: 0.65, metalness: 0.05 });
}
