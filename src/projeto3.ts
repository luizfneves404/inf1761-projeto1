// Projeto 3: cena base (chão + objetos simples + luz pontual) sobre a qual
// as técnicas de animação/renderização escolhidas são adicionadas.
//
// Ordem das transformações: Transform multiplica à direita, então em
//   trf.translate(...); trf.scale(...);
// o objeto é primeiro escalado e depois transladado (M = T * S).

import * as gm from "./graphicsmath";
import { Camera3D } from "./camera3d";
import { PointLight } from "./pointlight";
import { Shader } from "./shader";
import { Pipeline } from "./pipeline";
import { PhongMaterial } from "./phongmaterial";
import { Transform } from "./transform";
import { Node } from "./node";
import { Scene } from "./scene";
import { Renderer } from "./renderer";
import { Cube } from "./cube";
import { Sphere } from "./sphere";

let canvas: HTMLCanvasElement | null = null;
let device: GPUDevice | null = null;
let context: GPUCanvasContext | null = null;
let renderer: Renderer | null = null;
let camera: Camera3D | null = null;
let scene: Scene | null = null;

let animationFrameId: number | null = null;
let disposed = false;

function cleanup(): void {
  if (disposed) return;
  disposed = true;
  if (animationFrameId !== null) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }
  context?.unconfigure();
  context = null;
  device?.destroy();
  device = null;
  renderer = null;
  camera = null;
  scene = null;
  canvas = null;
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    cleanup();
  });
}

const viewerPos = gm.vec3(0.0, 4.0, 9.0);

// Nó com uma única forma: transladado para (x, y, z) e escalado por (sx, sy, sz).
function placed(
  shape: Cube | Sphere,
  material: PhongMaterial,
  [x, y, z]: [number, number, number],
  [sx, sy, sz]: [number, number, number],
): Node {
  const trf = new Transform();
  trf.translate(x, y, z);
  trf.scale(sx, sy, sz);
  return new Node({ trf, apps: [material], shps: [shape] });
}

async function initialize(device: GPUDevice, targetFormat: GPUTextureFormat): Promise<void> {
  if (canvas === null) throw new Error("canvas not found");
  camera = new Camera3D(viewerPos[0], viewerPos[1], viewerPos[2]);
  camera.createArcball().attach(canvas);

  // Luz pontual (w = 1 em light_position), definida no espaço do mundo.
  const light = new PointLight(2.0, 6.0, 3.0, "world");

  // Iluminação de Phong por fragmento (código base do professor).
  const shader = await Shader.load(device, "/shaders/ilum_frag/lit.wgsl", {
    light,
    space: "world",
  });
  shader.setVertexBuffers([
    {
      arrayStride: 3 * 4,
      stepMode: "vertex",
      attributes: [{ format: "float32x3", offset: 0, varName: "coord" }],
    },
    {
      arrayStride: 3 * 4,
      stepMode: "vertex",
      attributes: [{ format: "float32x3", offset: 0, varName: "normal" }],
    },
  ]);
  const pipeline = new Pipeline(shader, targetFormat);

  const floorMat = new PhongMaterial(0.8, 0.8, 0.8);
  const red = new PhongMaterial(1.0, 0.3, 0.3);
  const blue = new PhongMaterial(0.3, 0.5, 1.0);
  const yellow = new PhongMaterial(1.0, 0.9, 0.4);
  for (const m of [floorMat, red, blue, yellow]) shader.addMaterial(m);

  const cube = new Cube(device);
  const sphere = new Sphere(device);

  // O cubo unitário ocupa y em [0, 1]; o chão é uma placa fina com o topo em y = 0.
  const root = new Node({
    pipeline,
    nodes: [
      placed(cube, floorMat, [0, -0.1, 0], [10, 0.1, 10]),
      placed(cube, yellow, [-1.5, 0, 0], [1, 1, 1]),
      placed(sphere, red, [1.0, 0.6, 0.5], [0.6, 0.6, 0.6]),
      placed(sphere, blue, [0.0, 0.4, 2.0], [0.4, 0.4, 0.4]),
    ],
  });
  scene = new Scene(root);
}

function draw(): void {
  if (disposed || context === null || renderer === null || camera === null || scene === null) {
    return;
  }
  renderer.render(context.getCurrentTexture(), scene, camera);
  animationFrameId = requestAnimationFrame(draw);
}

async function main(): Promise<void> {
  canvas = document.querySelector<HTMLCanvasElement>("canvas");
  if (canvas === null) throw new Error("canvas not found");
  const adapter = await navigator.gpu.requestAdapter();
  if (adapter === null) throw new Error("no GPU adapter");
  device = await adapter.requestDevice();
  context = canvas.getContext("webgpu");
  if (context === null) throw new Error("webgpu context unavailable");
  const targetFormat = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format: targetFormat });

  renderer = new Renderer(device, { depthTest: true, clearValue: [0.1, 0.1, 0.15, 1.0] });
  await initialize(device, targetFormat);
  animationFrameId = requestAnimationFrame(draw);
}

void main();
