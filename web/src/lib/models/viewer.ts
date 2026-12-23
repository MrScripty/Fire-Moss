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
  Scene,
  Sphere,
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

export interface ModelView {
  yaw: number;
  pitch: number;
  distance: number;
}

const FIELD_OF_VIEW = 40;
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

  private constructor(model: Object3D) {
    const bounds = new Box3().setFromObject(model).getBoundingSphere(new Sphere());
    this.#radius = bounds.radius || 1;
    const centred = new Group();
    centred.add(model);
    centred.position.copy(bounds.center).negate();
    const key = new DirectionalLight(0xffffff, 1.5);
    key.position.set(1, 2, 3);
    this.#scene.add(centred, key, new AmbientLight(0xffffff, 0.3));
    this.#scene.environment = getRenderer().environment;
  }

  /** Rejects when the file is damaged or uses an unsupported extension. */
  static async load(data: ArrayBuffer, format: ModelFormat): Promise<ModelScene> {
    return new ModelScene(await parse(data, format));
  }

  render(canvas: HTMLCanvasElement, width: number, height: number, view: ModelView): void {
    const w = Math.max(1, Math.min(MAX_PIXELS, Math.round(width)));
    const h = Math.max(1, Math.min(MAX_PIXELS, Math.round(height)));
    const { renderer } = getRenderer();
    renderer.setSize(w, h, false);

    const fit = this.#radius / Math.sin((FIELD_OF_VIEW * Math.PI) / 360);
    const distance = fit * view.distance * Math.max(1, h / w);
    const flat = Math.cos(view.pitch) * distance;
    this.#camera.position.set(
      Math.sin(view.yaw) * flat,
      Math.sin(view.pitch) * distance,
      Math.cos(view.yaw) * flat,
    );
    this.#camera.lookAt(0, 0, 0);
    this.#camera.aspect = w / h;
    this.#camera.near = distance / 100;
    this.#camera.far = distance + this.#radius * 10;
    this.#camera.updateProjectionMatrix();
    renderer.render(this.#scene, this.#camera);

    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')?.drawImage(renderer.domElement, 0, 0);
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
