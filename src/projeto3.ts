// Projeto 3: cena base (chão + objetos simples + luz pontual) sobre a qual
// as técnicas de animação/renderização escolhidas são adicionadas.
//
// Ordem das transformações: Transform multiplica à direita, então em
//   trf.scale(...); trf.translate(...);
// o objeto é primeiro transladado e depois escalado (M = S * T).

import * as gm from "./graphicsmath";
import { Camera3D } from "./camera3d";
import type { CanvasSize } from "./camera";
import { PointLight } from "./pointlight";
import { Shader, type ShaderVertexBufferLayoutInput } from "./shader";
import { Pipeline } from "./pipeline";
import { PhongMaterial } from "./phongmaterial";
import { Transform } from "./transform";
import { Node } from "./node";
import { Scene } from "./scene";
import { Algorithm } from "./algorithm";
import { Framebuffer } from "./framebuffer";
import { Cube } from "./cube";
import { Sphere } from "./sphere";
import { Quad } from "./quad";
import { Texture } from "./texture";
import { Sampler } from "./sampler";
import { TextureSet } from "./textureset";
import { TexCube } from "./texcube";
import { SkyBox, SkyBoxTransform } from "./skybox";
import { Luxor } from "./luxor/luxor";
import type { LuxorEngine } from "./luxor/luxorengine";
import type { Animation } from "./luxor/animation";
import { createReadPaperAnimation } from "./luxor/readpaper";

let canvas: HTMLCanvasElement | null = null;
let device: GPUDevice | null = null;
let context: GPUCanvasContext | null = null;
let algorithm: Algorithm | null = null;
// Formato de cor dos alvos: a variante "-srgb" do formato do canvas (ver main).
let targetFormat: GPUTextureFormat | null = null;
// Amostragem múltipla (MSAA): 4 amostras por pixel, ou 1 (desligada). A
// tecla "m" alterna; a contagem é estado imutável do Pipeline, então os
// pipelines são refeitos a cada troca (ver makePipelines).
let sampleCount = 4;
let msaaTexture: GPUTexture | null = null;
let depthTexture: GPUTexture | null = null;
let makePipelines: ((sampleCount: number) => void) | null = null;
// Sombra planar com stencil. A tecla "s" alterna, para comparar.
let shadows = true;
// As passadas de um quadro (montadas em initialize, que conhece os nós).
let renderFrame: ((clearFb: Framebuffer, loadFb: Framebuffer, size: CanvasSize) => void) | null =
  null;
let camera: Camera3D | null = null;
let scene: Scene | null = null;
let lamp: LuxorEngine | null = null;
let readPaper: Animation | null = null;
let atPaper = false;
let lastTime: number | null = null;

let animationFrameId: number | null = null;
let disposed = false;

// Medidor de desempenho, para comparar as técnicas à mão (teclas m e s).
// Junta um segundo de quadros e então mostra duas médias:
// - FPS: quantos quadros o requestAnimationFrame entregou. Ele está preso
//   à taxa do monitor (vsync), então com folga fica em 60 (ou 144).
// - GPU: ms do início do desenho até a GPU avisar que terminou todo o
//   trabalho enviado (onSubmittedWorkDone). Não depende do vsync, então
//   mostra o custo mesmo quando o FPS está no teto.
const stats = { start: 0, frames: 0, gpuMs: 0, gpuFrames: 0 };
let statsLabel: HTMLElement | null = null;
// Que GPU o navegador entregou. Se o WebGPU cair no emulador em software
// (o navegador desenha no processador), os tempos não dizem nada da placa.
let adapterName = "";

function updateStats(time: number): void {
  if (stats.start === 0) stats.start = time;
  stats.frames += 1;
  const elapsed = time - stats.start;
  if (elapsed < 1000 || statsLabel === null) return;
  const fps = (stats.frames * 1000) / elapsed;
  const gpu = stats.gpuFrames > 0 ? stats.gpuMs / stats.gpuFrames : 0;
  statsLabel.textContent =
    `${fps.toFixed(0)} FPS | GPU ${gpu.toFixed(2)} ms/quadro\n` +
    `MSAA ${sampleCount}x (m) | sombra ${shadows ? "ligada" : "desligada"} (s)\n` +
    adapterName;
  stats.start = time;
  stats.frames = 0;
  stats.gpuMs = 0;
  stats.gpuFrames = 0;
}

function cleanup(): void {
  if (disposed) return;
  disposed = true;
  if (animationFrameId !== null) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }
  window.removeEventListener("keydown", onKey);
  context?.unconfigure();
  context = null;
  device?.destroy();
  device = null;
  algorithm = null;
  msaaTexture?.destroy();
  depthTexture?.destroy();
  camera = null;
  scene = null;
  canvas = null;
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    cleanup();
  });
}

const viewerPos = gm.vec3(3.0, 3.5, 6.0);

// Layout de buffers de vértice (Cube/Sphere: 0=coord, 1=normal, 2=tangente, 3=texcoord).
const COORD_NORMAL: ShaderVertexBufferLayoutInput[] = [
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
];
const COORD_NORMAL_TEXCOORD: ShaderVertexBufferLayoutInput[] = [
  ...COORD_NORMAL,
  { arrayStride: 3 * 4, stepMode: "vertex", attributes: [] }, // tangente: não usada
  {
    arrayStride: 2 * 4,
    stepMode: "vertex",
    attributes: [{ format: "float32x2", offset: 0, varName: "texcoord" }],
  },
];
// Quad: coordenadas 2D, reaproveitadas como texcoord.
const QUAD: ShaderVertexBufferLayoutInput[] = [
  {
    arrayStride: 2 * 4,
    stepMode: "vertex",
    attributes: [{ format: "float32x2", offset: 0, varName: "coord" }],
  },
  {
    arrayStride: 2 * 4,
    stepMode: "vertex",
    attributes: [{ format: "float32x2", offset: 0, varName: "texcoord" }],
  },
];

// Cores escolhidas a olho estão em sRGB (codificadas, como num seletor de
// cor). Os shaders fazem contas de luz, que só valem com valores
// proporcionais à luz (lineares). Como o alvo agora é "-srgb", o hardware
// recodifica na escrita; então cada cor autorada é decodificada aqui, uma
// vez, com a curva sRGB. 0 e 1 não mudam.
function linear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function srgbMaterial(r: number, g: number, b: number): PhongMaterial {
  return new PhongMaterial(linear(r), linear(g), linear(b));
}

// Matriz de sombra planar: projeta a cena, a partir da luz pontual l, sobre
// o plano n (n.x + d = 0). M = (n.l) I - l n^T, com l = (lx, ly, lz, 1).
// Cada vec4 é uma coluna: M[i][j] = (n.l) delta_ij - l_i n_j. O ponto
// projetado sai com w = n.l - n.p, e a divisão por w (depois do vertex
// shader) completa a projeção. Transcrição do shadowMatrix da aula.
function shadowMatrix(n: gm.Vec4, l: gm.Vec4): gm.Mat4 {
  const ndotl = n[0] * l[0] + n[1] * l[1] + n[2] * l[2];
  return gm.mat4FromColumns(
    gm.vec4(ndotl + n[3] - l[0] * n[0], -l[1] * n[0], -l[2] * n[0], -n[0]),
    gm.vec4(-l[0] * n[1], ndotl + n[3] - l[1] * n[1], -l[2] * n[1], -n[1]),
    gm.vec4(-l[0] * n[2], -l[1] * n[2], ndotl + n[3] - l[2] * n[2], -n[2]),
    gm.vec4(-l[0] * n[3], -l[1] * n[3], -l[2] * n[3], ndotl),
  );
}

// Stencil, como na aula: o depth buffer passa a ter 8 bits de stencil.
const DEPTH_STENCIL_FORMAT: GPUTextureFormat = "depth24plus-stencil8";

// Marcação: o teste de stencil sempre falha ("never"), então nada vai para
// cor nem profundidade; em todos os casos o stencil recebe stencilReference.
const MARK: GPUStencilFaceState = {
  compare: "never",
  failOp: "replace",
  depthFailOp: "replace",
  passOp: "replace",
};
// Chão iluminado: passa só onde o stencil NÃO vale 1 (fora da sombra).
const OUTSIDE_MARK: GPUStencilFaceState = {
  compare: "not-equal",
  failOp: "keep",
  depthFailOp: "keep",
  passOp: "keep",
};

// Cena do projeto 2 (mesa com objetos) sobre um chão, com uma luz pontual
// no lugar do spot. Sem fog e sem plano de corte.
async function initialize(device: GPUDevice, format: GPUTextureFormat): Promise<void> {
  if (canvas === null) throw new Error("canvas not found");
  camera = new Camera3D(viewerPos[0], viewerPos[1], viewerPos[2]);
  camera.createArcball().attach(canvas);

  // Luz pontual (w = 1 em light_position), definida no espaço do mundo; o
  // motor a converte para o espaço de iluminação do shader (câmera).
  // A luz vem de onde está o sol da imagem do skybox: direção
  // (-0.30, 1.00, 0.55), tirada do texel do sol na aula de ambiente. Assim o
  // brilho especular do espelho cai sobre o sol refletido, e a sombra é
  // coerente com o céu.
  const lightPos = gm.vec4(-1.5, 5.0, 2.75, 1.0);
  const light = new PointLight(lightPos[0], lightPos[1], lightPos[2], "world");
  // A ambiente padrão (0.2) agora é linear, e na tela apareceria como ~48%
  // de brilho: a sombra ficaria lavada. 0.3 em sRGB dá ~0.07 linear.
  const ambient = linear(0.3);
  light.setAmbient(ambient, ambient, ambient);

  // Os shaders calculam o vetor de visão como -posição, o que só vale no
  // espaço da câmera (olho na origem).
  const shader = await Shader.load(device, "/shaders/ilum_frag/lit.wgsl", {
    light,
    space: "camera",
  });
  shader.setVertexBuffers(COORD_NORMAL);

  const shdPaper = await Shader.load(device, "/shaders/ilum_frag/textured.wgsl", {
    light,
    space: "camera",
  });
  shdPaper.setVertexBuffers(QUAD);

  const shdBall = await Shader.load(device, "/shaders/projeto3/lit_textured.wgsl", {
    light,
    space: "camera",
  });
  shdBall.setVertexBuffers(COORD_NORMAL_TEXCOORD);

  // Mapeamento de ambiente: o mesmo cubo (TextureSet) no fundo e no reflexo.
  // Os dois shaders trabalham no espaço do MUNDO, onde o cubo está preso.
  const shdSky = await Shader.load(device, "/shaders/projeto3/skybox.wgsl", { space: "world" });
  shdSky.setVertexBuffers([
    {
      arrayStride: 3 * 4,
      stepMode: "vertex",
      attributes: [{ format: "float32x3", offset: 0, varName: "pos" }],
    },
  ]);
  const shdMirror = await Shader.load(device, "/shaders/projeto3/mirror.wgsl", {
    light,
    space: "world",
  });
  shdMirror.setVertexBuffers(COORD_NORMAL);
  const skyTextures = new TextureSet([
    await TexCube.load(device, "environment_texture", "/images/skybox.jpg"),
    new Sampler(device, "environment_sampler"),
  ]);
  shdSky.addTextureSet(skyTextures);
  shdMirror.addTextureSet(skyTextures);
  // base_color branca: o espelho ideal, sem cor própria
  const mirrorMat = new PhongMaterial(1.0, 1.0, 1.0);
  shdMirror.addMaterial(mirrorMat);

  const floorMat = srgbMaterial(0.55, 0.45, 0.35);
  const white = srgbMaterial(1.0, 1.0, 1.0);
  const green = srgbMaterial(0.5, 1.0, 0.5);
  const red = srgbMaterial(1.0, 0.5, 0.5);
  const yellow = srgbMaterial(1.0, 1.0, 0.5);
  for (const m of [floorMat, white, red, yellow]) shader.addMaterial(m);
  shdPaper.addMaterial(white);
  shdBall.addMaterial(green);

  const paperTextures = new TextureSet([
    await Texture.load(device, "decal_texture", "/images/paper.jpg"),
    new Sampler(device, "decal_sampler"),
  ]);
  shdPaper.addTextureSet(paperTextures);
  const ballTextures = new TextureSet([
    await Texture.load(device, "decal_texture", "/images/soccer_ball.jpg"),
    new Sampler(device, "decal_sampler"),
  ]);
  shdBall.addTextureSet(ballTextures);

  const cube = new Cube(device);
  const quad = new Quad(device);
  const sphere = new Sphere(device);

  // Medidas (cubo unitário: x,z em [-0.5, 0.5], y em [0, 1]):
  //   tampo: y em [-0.3, 0]; pernas: y em [-1.8, -0.3]; chão: topo em y = -1.8.
  const trfTop = new Transform();
  trfTop.scale(3.0, 0.3, 3.0);
  trfTop.translate(0.0, -1.0, 0.0);

  function tableLeg(x: number, z: number): Node {
    const trf = new Transform();
    trf.scale(0.3, 1.5, 0.3);
    trf.translate(x, -1.2 - 0.001, z);
    return new Node({ trf, apps: [white], shps: [cube] });
  }

  const trfFloor = new Transform();
  trfFloor.translate(0.0, -1.9, 0.0);
  trfFloor.scale(12.0, 0.1, 12.0);

  // tijolo levemente acima do tampo, para não coincidir com ele (z-fighting)
  const trfBrick = new Transform();
  trfBrick.scale(1.0, 0.5, 1.0);
  trfBrick.translate(0, 0.001, 0.0);

  const trfBall = new Transform();
  trfBall.scale(0.3, 0.3, 0.3);
  trfBall.translate(0.0, 2.7, 0.0);

  const trfPaper = new Transform();
  trfPaper.translate(0.8, 0.0, 0.8);
  trfPaper.rotate(30.0, 0.0, 1.0, 0.0);
  trfPaper.rotate(90.0, -1.0, 0.0, 0.0);
  trfPaper.scale(0.5, 0.7, 1.0);

  const trfRedBall = new Transform();
  trfRedBall.scale(0.4, 0.4, 0.4);
  trfRedBall.translate(2.5, 1.0, -2.5);

  // Luminária do professor: malhas com ~65 unidades de altura, escaladas
  // para ~1.3 e apoiadas no tampo (y = 0). A frente dela é o +z local.
  const LAMP_SCALE = 0.02;
  const luxor = await Luxor.load(device);
  for (const m of luxor.getMaterials()) shader.addMaterial(m);
  lamp = luxor.getEngine();

  // Onde ler o papel, a partir da própria matriz dele. O quad ocupa
  // [0,1]x[0,1] e o topo da imagem fica em y = 1 (t corre ao contrário de y),
  // então o leitor fica além da borda y = 0 olhando na direção +y local.
  const paperM = trfPaper.getMatrix();
  const bottomMid = gm.mat4MulVec4(paperM, [0.5, 0, 0, 1]);
  const topMid = gm.mat4MulVec4(paperM, [0.5, 1, 0, 1]);
  const axisX = topMid[0] - bottomMid[0];
  const axisZ = topMid[2] - bottomMid[2];
  const axisLen = Math.hypot(axisX, axisZ);
  const readDirX = axisX / axisLen;
  const readDirZ = axisZ / axisLen;
  const margin = 0.3; // raio da base (~0.27) + folga
  const readX = bottomMid[0] - readDirX * margin;
  const readZ = bottomMid[2] - readDirZ * margin;

  // Começa num canto livre da mesa, virada para o ponto de leitura.
  const startX = -0.9;
  const startZ = 1.1;
  const hopCount = 3;
  const toReadX = readX - startX;
  const toReadZ = readZ - startZ;
  // Ângulo em Y que leva o +z local à direção (dx, dz): atan2(dx, dz).
  const heading = (Math.atan2(toReadX, toReadZ) * 180) / Math.PI;
  const readHeading = (Math.atan2(readDirX, readDirZ) * 180) / Math.PI;
  let turnAngle = readHeading - heading;
  turnAngle = ((((turnAngle + 180) % 360) + 360) % 360) - 180; // menor giro, em (-180, 180]
  readPaper = createReadPaperAnimation(lamp, {
    hopCount,
    hopDistance: Math.hypot(toReadX, toReadZ) / hopCount / LAMP_SCALE,
    turnAngle,
  });

  const trfLamp = new Transform();
  trfLamp.translate(startX, 0.0, startZ);
  trfLamp.rotate(heading, 0.0, 1.0, 0.0);
  trfLamp.scale(LAMP_SCALE, LAMP_SCALE, LAMP_SCALE);
  const lampNode = new Node({ trf: trfLamp, nodes: [luxor.getNode()] });

  // Esfera espelhada apoiada no chão (topo em y = -1.8), ao lado da mesa.
  const trfMirror = new Transform();
  trfMirror.translate(2.6, -1.2, -0.2);
  trfMirror.scale(0.6, 0.6, 0.6);
  const mirrorNode = new Node({ trf: trfMirror, apps: [mirrorMat, skyTextures], shps: [sphere] });

  // O fundo: um cubo em volta da câmera, numa cena só dele (é a primeira
  // passada, e não pode entrar na passada que marca a sombra).
  const skyRoot = new Node({
    trf: new SkyBoxTransform(),
    apps: [skyTextures],
    shps: [new SkyBox(device)],
  });
  const sky = new Scene(skyRoot);

  const paperNode = new Node({ trf: trfPaper, apps: [white, paperTextures], shps: [quad] });
  const ballNode = new Node({ trf: trfBall, apps: [green, ballTextures], shps: [sphere] });

  const root = new Node({
    nodes: [
      new Node({ trf: trfTop, apps: [white], shps: [cube] }),
      new Node({ trf: trfBrick, apps: [yellow], shps: [cube] }),
      tableLeg(4.5, 4.5),
      tableLeg(-4.5, 4.5),
      tableLeg(4.5, -4.5),
      tableLeg(-4.5, -4.5),
      paperNode,
      ballNode,
      mirrorNode,
      new Node({ trf: trfRedBall, apps: [red], shps: [sphere] }),
      lampNode,
    ],
  });
  scene = new Scene(root);
  const objects = scene;

  // O receptor da sombra: o chão, numa cena só dele.
  const floorRoot = new Node({ trf: trfFloor, apps: [floorMat], shps: [cube] });
  const floor = new Scene(floorRoot);

  // Sombra sobre o topo do chão, y = -1.8: o plano y + 1.8 = 0.
  const floorPlane = gm.vec4(0.0, 1.0, 0.0, 1.8);
  const trfShadow = new Transform();
  trfShadow.multMatrix(shadowMatrix(floorPlane, lightPos));

  // A contagem de amostras faz parte do estado imutável do Pipeline: o
  // pipeline e a passada têm de declarar a mesma contagem. Trocar o MSAA é,
  // portanto, refazer os pipelines (ver a tecla "m").
  interface Pipelines {
    scene: Pipeline; // cena normal (e chão só com a ambiente)
    paper: Pipeline;
    ball: Pipeline;
    sceneMark: Pipeline; // cena achatada no chão: só marca o stencil
    paperMark: Pipeline;
    ballMark: Pipeline;
    floorLit: Pipeline; // chão iluminado, só fora da sombra
    mirror: Pipeline;
    mirrorMark: Pipeline;
    sky: Pipeline;
  }
  let pip: Pipelines | null = null;
  makePipelines = (count: number): void => {
    const multisample = { count };
    const normal = { multisample, depthStencil: { format: DEPTH_STENCIL_FORMAT } };
    const mark = {
      multisample,
      depthStencil: { format: DEPTH_STENCIL_FORMAT, stencilFront: MARK, stencilBack: MARK },
      stencilReference: 1,
    };
    pip = {
      scene: new Pipeline(shader, format, normal),
      // depthBias tira o z-fighting entre o papel e o tampo logo abaixo dele.
      paper: new Pipeline(shdPaper, format, {
        multisample,
        depthStencil: { format: DEPTH_STENCIL_FORMAT, depthBias: -1, depthBiasSlopeScale: -1 },
      }),
      ball: new Pipeline(shdBall, format, normal),
      mirror: new Pipeline(shdMirror, format, normal),
      // O skybox não grava profundidade: passa no teste, mas o que vier
      // depois o cobre, mesmo ele estando colado na câmera.
      sky: new Pipeline(shdSky, format, {
        multisample,
        depthStencil: { format: DEPTH_STENCIL_FORMAT, depthWriteEnabled: false },
      }),
      // O papel e a bola têm pipeline próprio (outro shader), que venceria o
      // da raiz: cada um precisa da sua versão de marcação.
      sceneMark: new Pipeline(shader, format, mark),
      paperMark: new Pipeline(shdPaper, format, mark),
      ballMark: new Pipeline(shdBall, format, mark),
      mirrorMark: new Pipeline(shdMirror, format, mark),
      // "equal" na profundidade: só repinta o que o próprio chão deixou no
      // buffer na passada anterior; não grava profundidade de novo.
      floorLit: new Pipeline(shader, format, {
        multisample,
        depthStencil: {
          format: DEPTH_STENCIL_FORMAT,
          depthCompare: "equal",
          depthWriteEnabled: false,
          stencilFront: OUTSIDE_MARK,
          stencilBack: OUTSIDE_MARK,
        },
        stencilReference: 1,
      }),
    };
  };
  makePipelines(sampleCount);

  function useScenePipelines(marking: boolean): void {
    if (pip === null) return;
    root.setPipeline(marking ? pip.sceneMark : pip.scene);
    paperNode.setPipeline(marking ? pip.paperMark : pip.paper);
    ballNode.setPipeline(marking ? pip.ballMark : pip.ball);
    mirrorNode.setPipeline(marking ? pip.mirrorMark : pip.mirror);
  }

  // As passadas de um quadro. Cada uma é um render pass com o seu submit:
  // entre elas muda o bloco global (a luz), e um write_buffer só vale para
  // os desenhos submetidos depois dele.
  renderFrame = (clearFb: Framebuffer, loadFb: Framebuffer, size: CanvasSize): void => {
    if (algorithm === null || camera === null || pip === null) return;
    // 0. Limpa e desenha o fundo, primeiro.
    skyRoot.setPipeline(pip.sky);
    algorithm.renderPass(clearFb, sky, camera, size);
    // 1. A cena (sem o chão).
    useScenePipelines(false);
    algorithm.renderPass(loadFb, objects, camera, size);
    if (!shadows) {
      floorRoot.setPipeline(pip.scene);
      algorithm.renderPass(loadFb, floor, camera, size);
      return;
    }
    // 2. Marca no stencil a cena projetada no chão: M na raiz, e a cena
    //    inteira se achata. Sombras que se sobrepõem marcam o mesmo 1.
    root.setTransform(trfShadow);
    useScenePipelines(true);
    algorithm.renderPass(loadFb, objects, camera, size);
    root.setTransform(null);
    useScenePipelines(false);
    // 3. O chão só com a luz ambiente, em toda parte. Desliga-se a luz, e
    //    não o material: a ambiente também é base_color vezes a luz.
    light.setDiffuse(0.0, 0.0, 0.0);
    light.setSpecular(0.0, 0.0, 0.0);
    floorRoot.setPipeline(pip.scene);
    algorithm.renderPass(loadFb, floor, camera, size);
    // 4. O chão iluminado de novo, onde o stencil não foi marcado.
    light.setDiffuse(0.8, 0.8, 0.8);
    light.setSpecular(1.0, 1.0, 1.0);
    floorRoot.setPipeline(pip.floorLit);
    algorithm.renderPass(loadFb, floor, camera, size);
  };
}

// Os anexos da passada. Com MSAA, o desenho vai para uma textura com
// `sampleCount` amostras por pixel, e a textura do canvas (uma amostra)
// é o resolve_target: ao fim da passada o hardware tira a média das
// amostras de cada pixel e grava ali. A profundidade precisa da mesma
// contagem de amostras que a cor.
// A primeira passada limpa (clear_fb); as outras partem do que a anterior
// deixou (load_fb): cor, profundidade e stencil.
function makeFramebuffers(
  device: GPUDevice,
  target: GPUTexture,
): { clear: Framebuffer; load: Framebuffer } {
  const w = target.width;
  const h = target.height;
  const stale = (t: GPUTexture | null): boolean =>
    t === null || t.width !== w || t.height !== h || t.sampleCount !== sampleCount;
  if (stale(depthTexture)) {
    depthTexture?.destroy();
    depthTexture = device.createTexture({
      size: [w, h, 1],
      format: DEPTH_STENCIL_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
      sampleCount,
    });
  }
  if (sampleCount > 1 && stale(msaaTexture)) {
    msaaTexture?.destroy();
    msaaTexture = device.createTexture({
      size: [w, h, 1],
      format: targetFormat ?? target.format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
      sampleCount,
    });
  }
  const color: GPURenderPassColorAttachment = {
    view: target.createView({ format: targetFormat ?? target.format }),
    clearValue: [0.0, 0.0, 0.0, 1.0], // o skybox cobre o fundo
    loadOp: "clear",
    storeOp: "store",
  };
  if (sampleCount > 1 && msaaTexture !== null) {
    color.view = msaaTexture.createView();
    color.resolveTarget = target.createView({ format: targetFormat ?? target.format });
  }
  const depthView = (depthTexture as GPUTexture).createView();
  return {
    clear: new Framebuffer([color], {
      view: depthView,
      depthClearValue: 1.0,
      depthLoadOp: "clear",
      depthStoreOp: "store",
      stencilClearValue: 0,
      stencilLoadOp: "clear",
      stencilStoreOp: "store",
    }),
    load: new Framebuffer([{ ...color, loadOp: "load" }], {
      view: depthView,
      depthLoadOp: "load",
      depthStoreOp: "store",
      stencilLoadOp: "load",
      stencilStoreOp: "store",
    }),
  };
}

function draw(time: number): void {
  if (disposed || device === null || context === null || renderFrame === null) {
    return;
  }
  const dt = lastTime === null ? 0 : (time - lastTime) / 1000;
  lastTime = time;
  lamp?.update(dt);
  updateStats(time);
  const target = context.getCurrentTexture();
  const fb = makeFramebuffers(device, target);
  const t0 = performance.now();
  renderFrame(fb.clear, fb.load, [target.width, target.height]);
  void device.queue.onSubmittedWorkDone().then(() => {
    stats.gpuMs += performance.now() - t0;
    stats.gpuFrames += 1;
  });
  animationFrameId = requestAnimationFrame(draw);
}

async function main(): Promise<void> {
  canvas = document.querySelector<HTMLCanvasElement>("canvas");
  statsLabel = document.querySelector<HTMLElement>("#stats");
  if (canvas === null) throw new Error("canvas not found");
  const adapter = await navigator.gpu.requestAdapter();
  if (adapter === null) throw new Error("no GPU adapter");
  const info = adapter.info;
  adapterName =
    `GPU: ${[info.vendor, info.architecture, info.description].filter((s) => s).join(" ")}` +
    (info.isFallbackAdapter ? " (EMULADA NO PROCESSADOR)" : "");
  device = await adapter.requestDevice();
  context = canvas.getContext("webgpu");
  if (context === null) throw new Error("webgpu context unavailable");
  // O canvas não aceita formato "-srgb" direto, mas aceita uma vista
  // "-srgb" dele (viewFormats). Com alvo "-srgb", o hardware recebe cores
  // lineares do shader e as codifica ao gravar - e o resolve do MSAA tira
  // a média em espaço linear, como pede a aula.
  const canvasFormat = navigator.gpu.getPreferredCanvasFormat();
  targetFormat = `${canvasFormat}-srgb` as GPUTextureFormat;
  context.configure({ device, format: canvasFormat, viewFormats: [targetFormat] });

  algorithm = new Algorithm(device);
  await initialize(device, targetFormat);
  window.addEventListener("keydown", onKey);
  animationFrameId = requestAnimationFrame(draw);
}

function onKey(event: KeyboardEvent): void {
  // m: liga/desliga o MSAA (4 amostras <-> 1)
  if (event.key === "m" && makePipelines !== null) {
    sampleCount = sampleCount === 4 ? 1 : 4;
    makePipelines(sampleCount);
    console.log(`MSAA: ${sampleCount} amostra(s) por pixel`);
    return;
  }
  // s: liga/desliga a sombra planar
  if (event.key === "s") {
    shadows = !shadows;
    return;
  }
  if (lamp === null) return;
  if (event.key === "d") lamp.standDown();
  else if (event.key === "u") lamp.standUp();
  else if (event.key === "j") lamp.jumpForward();
  else if (event.key === "b") lamp.jumpBackward();
  // r: vai ler o papel (ou, se já leu, rebobina e volta ao início)
  else if (event.key === "r" && readPaper !== null) {
    if (lamp.play(readPaper, atPaper)) atPaper = !atPaper;
  }
}

void main();
