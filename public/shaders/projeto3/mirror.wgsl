// Reflexão de ambiente (aula de mapeamento de ambiente): o espelho. A cor é
// o texel do cubo na direção refletida r = reflect(-v, n), mais o brilho
// especular da luz. Espaço de iluminação: MUNDO, porque o cubo está preso ao
// mundo; no espaço da câmera, r giraria junto com ela e o reflexo
// acompanharia o olhar, e não o ambiente.
// Diferença da aula: a luz é pontual (light_position, w = 1), e não direcional.

struct Matrix {
  vertex: mat4x4<f32>,
  normal: mat4x4<f32>,
}
@group(1) @binding(0) var<storage, read> matrix: array<Matrix>;

struct Global {
  projection: mat4x4<f32>,
  light_specular: vec3<f32>,
  light_position: vec4<f32>,
  camera_position: vec4<f32>,
}
@group(0) @binding(0) var<uniform> global: Global;

struct Material {
  base_color: vec3<f32>,
  opacity: f32,
  specular_color: vec3<f32>,
  shininess: f32,
}
@group(2) @binding(0) var<uniform> material: Material;

@group(3) @binding(0) var environment_texture: texture_cube<f32>;
@group(3) @binding(1) var environment_sampler: sampler;

const flip = vec3<f32>(1.0, 1.0, -1.0);

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) normal: vec3<f32>,
  @location(1) light: vec3<f32>,
  @location(2) view: vec3<f32>,
}

@vertex
fn vs_main(@builtin(instance_index) instance_index: u32, @location(0) coord: vec3<f32>, @location(1) normal: vec3<f32>) -> VertexOutput {
  let m = matrix[instance_index];
  let p = m.vertex * vec4<f32>(coord, 1.0);
  var out: VertexOutput;
  out.normal = normalize((m.normal * vec4<f32>(normal, 0.0)).xyz);
  // no mundo, o olho não está na origem: a visão vai do ponto à câmera
  out.view = global.camera_position.xyz - p.xyz;
  out.light = global.light_position.xyz - p.xyz;
  out.position = global.projection * p;
  return out;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
  // luz e vista chegam sem normalizar (ver ilum_frag/lit.wgsl): interpolar
  // (luz - p) e (camera - p) é exato; a direção sai daqui.
  let normal = normalize(in.normal);
  let view = normalize(in.view);
  let light = normalize(in.light);
  // o olho vê, no espelho, o que está na direção refletida; mesma troca em z
  // do skybox, senão o reflexo não casa com o fundo
  let dir = reflect(-view, normal) * flip;
  var color = material.base_color * textureSample(environment_texture, environment_sampler, dir).rgb;
  let ndotl = dot(normal, light);
  if (ndotl > 0.0) {
    let refl = normalize(reflect(-light, normal));
    color += material.specular_color * global.light_specular.rgb * pow(max(0.0, dot(refl, view)), material.shininess);
  }
  return vec4<f32>(color, 1.0);
}
