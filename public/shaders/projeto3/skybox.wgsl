// Skybox da aula de mapeamento de ambiente: um cubo [-1,1]^3 em volta da
// câmera (SkyBoxTransform o translada para o olho), desenhado com a própria
// textura do ambiente. Espaço de iluminação: mundo, então "projection" já é
// P V, e a posição do vértice no objeto é a direção no mundo (o cubo não gira).

struct Matrix {
  vertex: mat4x4<f32>,
}
@group(1) @binding(0) var<storage, read> matrix: array<Matrix>;

struct Global {
  projection: mat4x4<f32>,
}
@group(0) @binding(0) var<uniform> global: Global;

// sem material, as texturas ficam no grupo 2: os índices de grupo não podem ter buracos
@group(2) @binding(0) var environment_texture: texture_cube<f32>;
@group(2) @binding(1) var environment_sampler: sampler;

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) dir: vec3<f32>,
}

@vertex
fn vs_main(@builtin(instance_index) instance_index: u32, @location(0) pos: vec3<f32>) -> VertexOutput {
  var out: VertexOutput;
  // a posição do vértice é a direção de consulta; interpolada na face, chega
  // ao fragmento sem precisar normalizar
  out.dir = pos;
  out.position = global.projection * (matrix[instance_index].vertex * vec4<f32>(pos, 1.0));
  return out;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
  // o mundo é dextrógiro e o cubo é levógiro: troca-se o sinal de z
  return textureSample(environment_texture, environment_sampler, in.dir * vec3<f32>(1.0, 1.0, -1.0));
}
