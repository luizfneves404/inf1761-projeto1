// Ported from python/main_3d.py: a lit cube/sphere plus a textured
// decal quad over a floor, with an arcball-controlled camera.

import * as gm from "./graphicsmath";
import { Camera3D } from "./camera3d";
import { SpotLight } from "./spotlight";
import { Shader } from "./shader";
import { Pipeline } from "./pipeline";
import { PhongMaterial } from "./phongmaterial";
import { Transform } from "./transform";
import { Node } from "./node";
import { Scene } from "./scene";
import { Renderer } from "./renderer";
import { Cube } from "./cube";
import { Sphere } from "./sphere";

let canvas: HTMLCanvasElement | null = null,
  device: GPUDevice,
  context: GPUCanvasContext | null = null,
  renderer: Renderer | null = null,
  camera: Camera3D | null = null,
  scene: Scene | null = null;

const viewerPos = gm.vec3(2.0, 3.5, 4.0);

async function initialize(device: GPUDevice, targetFormat: GPUTextureFormat): Promise<void> {
  if (canvas === null) throw new Error("canvas not found");
  camera = new Camera3D(viewerPos[0], viewerPos[1], viewerPos[2]);
  const arcball = camera.createArcball();
  arcball.attach(canvas);

  const light = new SpotLight(
    { x: 3.0, y: 5.0, z: 3.0 },
    {
      x: -1.0,
      y: -1.7,
      z: -1.0,
    },
    0.174,
    20,
    "world",
  );

  const white = new PhongMaterial(1.0, 1.0, 1.0);
  const green = new PhongMaterial(0.5, 1.0, 0.5);
  const red = new PhongMaterial(1.0, 0.5, 0.5);
  const yellow = new PhongMaterial(1.0, 1.0, 0.5);

  const trf1 = new Transform();
  trf1.scale(3.0, 0.3, 3.0);
  trf1.translate(0.0, -1.0, 0.0);
  const trf2 = new Transform();
  trf2.scale(0.3, 0.3, 0.3);
  trf2.translate(0.0, 2.7, 0.0);

  const cube = new Cube(device);
  const sphere = new Sphere(device);

  const shader = await Shader.load(device, "/shaders/ilum_frag/lit_spot.wgsl", {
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
  const pipeline = new Pipeline(shader, targetFormat, { primitive: { cullMode: "back" } });

  shader.addMaterial(white);
  shader.addMaterial(green);
  shader.addMaterial(red);
  shader.addMaterial(yellow);

  function treeLeg(translateX: number, translateY: number, translateZ: number) {
    const trf4 = new Transform();
    trf4.scale(0.3, 1.5, 0.3);
    trf4.translate(translateX, translateY, translateZ);

    return new Node({ trf: trf4, apps: [white], shps: [cube] });
  }

  const trf5 = new Transform();
  trf5.scale(1.0, 0.5, 1.0);

  const trf6 = new Transform();
  trf6.scale(0.4, 0.4, 0.4);
  trf6.translate(2.5, 1.0, -2.5);

  const root = new Node({
    pipeline,
    nodes: [
      new Node({ trf: trf1, apps: [white], shps: [cube] }),
      new Node({ trf: trf5, apps: [yellow], shps: [cube] }),
      treeLeg(4.5, -1.2, 4.5),
      treeLeg(-4.5, -1.2, 4.5),
      treeLeg(4.5, -1.2, -4.5),
      treeLeg(-4.5, -1.2, -4.5),
      new Node({ trf: trf2, apps: [green], shps: [sphere] }),
      new Node({ trf: trf6, apps: [red], shps: [sphere] }),
    ],
  });
  scene = new Scene(root);
}

function draw(): void {
  if (context === null || renderer === null || camera === null || scene === null)
    throw new Error("context not initialized");
  const targetTexture = context.getCurrentTexture();
  renderer.render(targetTexture, scene, camera);
  requestAnimationFrame(draw);
}

function onKey(_event: KeyboardEvent): void {
  // "q" quitting a window doesn't map to a browser tab - left as a no-op.
}

async function main(): Promise<void> {
  canvas = document.querySelector<HTMLCanvasElement>("canvas");
  if (canvas === null) throw new Error("canvas not found");
  const adapter = await navigator.gpu.requestAdapter();
  if (adapter === null) throw new Error("no GPU adapter");
  device = await adapter.requestDevice();
  context = canvas.getContext("webgpu");
  if (context === null) throw new Error("webgpu context unavailable");
  // Preferred format WITH "-srgb": the GPU encodes linear->sRGB
  // automatically on output - correct as long as the shader does its
  // lighting math in linear space.
  const targetFormat = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format: targetFormat });

  renderer = new Renderer(device, { depthTest: true, clearValue: [1.0, 1.0, 1.0, 1.0] });

  await initialize(device, targetFormat);

  window.addEventListener("keydown", onKey);
  requestAnimationFrame(draw);
}

void main();
