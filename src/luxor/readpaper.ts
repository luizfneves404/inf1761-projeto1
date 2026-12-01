// Movimento novo da luminária (Projeto 3): ela vai pulando até o papel,
// vira de frente para ele, abaixa a cabeça e o "lê" varrendo-o devagar
// em duas linhas, e depois dá um pulo de alegria girando 360°.
//
// Tudo é feito com as peças do professor: cada Movement leva o Luxor de um
// keyframe (pose) a outro em T segundos, interpolando os ângulos de cada
// articulação; a Animation toca os Movements em sequência.
//
// Começa e termina na pose "down" (a mesma convenção do pulo do professor),
// então tocada ao contrário (reverse) ela "rebobina" e volta ao início.
//
// Unidades: translações em unidades da malha da luminária (ela tem ~65 de
// altura); ângulos em graus.

import * as gm from "../graphicsmath";
import type { Transform } from "../transform";
import type { LuxorEngine } from "./luxorengine";
import { LinearInterpolator } from "./linearinterpolator";
import { CubicInterpolator } from "./cubicinterpolator";
import { Animation } from "./animation";
import { Movement } from "./movement";

// Ângulos em X (graus) de cada articulação, relativos à pose "up" (tudo 0).
interface Pose {
  haste1: number;
  haste2: number;
  haste3: number;
  cupula: number;
}

// Poses do pulo do professor (ver createJumpForwardAnimation).
const DOWN: Pose = { haste1: -30, haste2: 120, haste3: -120, cupula: 30 }; // repouso
const CROUCH: Pose = { haste1: -40, haste2: 150, haste3: -145, cupula: 60 }; // agachada
const STRETCH: Pose = { haste1: 10, haste2: 50, haste3: -50, cupula: 65 }; // esticada no ar
const LAND: Pose = { haste1: -60, haste2: 160, haste3: -165, cupula: 60 }; // aterrissando

// Onde a luminária deve ir, calculado pela cena (ver projeto3.ts).
export interface ReadPaperPath {
  hopCount: number; // número de pulinhos até o papel
  hopDistance: number; // distância de cada pulinho (unidades da malha)
  turnAngle: number; // giro em Y, no lugar, para ficar de frente para o papel
}

// Rotação em torno de X de `from` a `to` graus.
function rotX(move: Movement, trf: Transform, from: number, to: number): void {
  move.addRotation(trf, new LinearInterpolator(gm.vec3(from, 0, 0), gm.vec3(to, 0, 0)));
}

// Rotação em torno de Y de `from` a `to` graus.
function rotY(move: Movement, trf: Transform, from: number, to: number): void {
  move.addRotation(trf, new LinearInterpolator(gm.vec3(0, from, 0), gm.vec3(0, to, 0)));
}

// Interpola as quatro articulações de uma pose para outra.
function pose(move: Movement, lamp: LuxorEngine, from: Pose, to: Pose): void {
  rotX(move, lamp.trfHaste1, from.haste1, to.haste1);
  rotX(move, lamp.trfHaste2, from.haste2, to.haste2);
  rotX(move, lamp.trfHaste3, from.haste3, to.haste3);
  rotX(move, lamp.trfCupula, from.cupula, to.cupula);
}

// Um pulo: agacha, sobe esticando, desce, volta ao repouso. Avança
// `distance` para frente (+z local), com altura máxima `height`, girando
// `turn` graus em Y durante o voo. A trajetória é um arco feito com duas
// curvas de Hermite (subida e descida): a tangente no topo é horizontal.
// Não combine distance != 0 com turn != 0: os incrementos de rotação
// entortariam a direção da translação.
function hop(
  lamp: LuxorEngine,
  distance: number,
  height: number,
  turn: number,
  airTime: number,
): Movement[] {
  const half = distance / 2;

  const crouch = new Movement(0.2);
  pose(crouch, lamp, DOWN, CROUCH);

  const up = new Movement(airTime / 2);
  up.addTranslation(
    lamp.trfAll,
    new CubicInterpolator(
      gm.vec3(0, 0, 0),
      gm.vec3(0, 2 * height, half), // sai do chão subindo
      gm.vec3(0, height, half),
      gm.vec3(0, 0, half), // no topo: só horizontal
    ),
  );
  rotX(up, lamp.trfBase, 0, -30); // inclina a base no ar, como o professor
  if (turn !== 0) rotY(up, lamp.trfAll, 0, turn / 2);
  pose(up, lamp, CROUCH, STRETCH);

  const down = new Movement(airTime / 2);
  down.addTranslation(
    lamp.trfAll,
    new CubicInterpolator(
      gm.vec3(0, height, half),
      gm.vec3(0, 0, half),
      gm.vec3(0, 0, distance),
      gm.vec3(0, -2 * height, half), // chega ao chão descendo
    ),
  );
  rotX(down, lamp.trfBase, -30, 0);
  if (turn !== 0) rotY(down, lamp.trfAll, turn / 2, turn);
  pose(down, lamp, STRETCH, LAND);

  const settle = new Movement(0.2);
  pose(settle, lamp, LAND, DOWN);

  return [crouch, up, down, settle];
}

// Leitura: abaixa a cabeça, varre o papel da esquerda para a direita em
// duas "linhas" e volta. Cada giro é desfeito na ordem inversa em que foi
// feito (Y antes de X), para a pose voltar exatamente ao repouso.
function read(lamp: LuxorEngine): Movement[] {
  const lookDown = 50; // graus a mais na cúpula, apontando para o papel
  const scan = 25; // meia-largura da varredura, em graus
  const nextLine = 8; // a haste 1 inclina um pouco para "descer de linha"

  const bow = new Movement(0.8);
  rotX(bow, lamp.trfCupula, 0, lookDown);

  const toLeft = new Movement(0.6);
  rotY(toLeft, lamp.trfCupula, 0, scan);

  const line1 = new Movement(2.0); // devagar
  rotY(line1, lamp.trfCupula, scan, -scan);

  const back = new Movement(0.5); // volta rápido e desce de linha
  rotY(back, lamp.trfCupula, -scan, scan);
  rotX(back, lamp.trfHaste1, 0, -nextLine);

  const line2 = new Movement(2.0);
  rotY(line2, lamp.trfCupula, scan, -scan);

  const center = new Movement(0.6);
  rotY(center, lamp.trfCupula, -scan, 0);
  rotX(center, lamp.trfHaste1, -nextLine, 0);

  const raise = new Movement(0.5);
  rotX(raise, lamp.trfCupula, lookDown, 0);

  return [bow, toLeft, line1, back, line2, center, raise];
}

export function createReadPaperAnimation(lamp: LuxorEngine, path: ReadPaperPath): Animation {
  const moves: Movement[] = [];
  for (let i = 0; i < path.hopCount; i++) {
    moves.push(...hop(lamp, path.hopDistance, 15, 0, 0.5));
  }
  moves.push(...hop(lamp, 0, 10, path.turnAngle, 0.6)); // vira para o papel
  moves.push(...read(lamp));
  moves.push(...hop(lamp, 0, 45, 360, 1.0)); // pulo de alegria
  return new Animation(moves);
}
