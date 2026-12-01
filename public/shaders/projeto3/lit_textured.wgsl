// Phong por fragmento (igual a ilum_frag/lit.wgsl, luz pontual) com a cor
// iluminada multiplicada por uma textura decal. Usado na bola de futebol.
// Equivale ao lit_spot_textured.wgsl do projeto 2 sem spot, fog e plano de corte.
// Espaço de iluminação: câmera (o olho está na origem, então view = -posição).

struct Matrix {
  vertex: mat4x4<f32>,
  normal: mat4x4<f32>,
}
@group(1) @binding(0) var<storage, read> matrix: array<Matrix>;

struct Global {
  projection: mat4x4<f32>,
  light_ambient: vec3<f32>,
  light_diffuse: vec3<f32>,
  light_specular: vec3<f32>,
  light_position: vec4<f32>,
}
@group(0) @binding(0) var<uniform> global: Global;

struct Material {
  base_color: vec3<f32>,
  opacity: f32,
  specular_color: vec3<f32>,
  shininess: f32,
}
@group(2) @binding(0) var<uniform> material: Material;

@group(3) @binding(0) var decal_texture: texture_2d<f32>;
@group(3) @binding(1) var decal_sampler: sampler;

struct VertexOutput {
  @builtin(position) clip_position: vec4<f32>,
  @location(0) normal: vec3<f32>,
  @location(1) light: vec3<f32>,
  @location(2) view: vec3<f32>,
  @location(3) texcoord: vec2<f32>,
}

@vertex
fn vs_main(
  @builtin(instance_index) instance_index: u32,
  @location(0) coord: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) texcoord: vec2<f32>,
) -> VertexOutput {
  let m = matrix[instance_index];
  var out: VertexOutput;
  let veye = (m.vertex * vec4<f32>(coord, 1.0)).xyz;
  if (global.light_position.w == 0.0) {
    out.light = normalize(global.light_position.xyz);
  } else {
    out.light = global.light_position.xyz - veye;
  }
  out.normal = (m.normal * vec4<f32>(normal, 0.0)).xyz;
  out.view = -veye;
  out.texcoord = texcoord;
  out.clip_position = global.projection * vec4<f32>(veye, 1.0);
  return out;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
  // luz e vista chegam sem normalizar: (luz - p) e (-p) variam de forma
  // afim com a posicao p, entao a interpolacao entre vertices da o valor
  // exato do pixel; so aqui, depois de interpolar, viram direcoes. Se
  // fossem normalizadas no vertice, a interpolacao erraria em triangulos
  // grandes (o chao). A normal tambem e renormalizada: interpolar encurta.
  let normal = normalize(in.normal);
  let light = normalize(in.light);
  let view = normalize(in.view);

  var color = material.base_color * global.light_ambient.rgb;
  let ndotl = dot(normal, light);
  if (ndotl > 0.0) {
    color += material.base_color * global.light_diffuse.rgb * ndotl;
    let refl = normalize(reflect(-light, normal));
    color += material.specular_color * global.light_specular.rgb * pow(max(0.0, dot(refl, view)), material.shininess);
  }
  return vec4<f32>(color, 1.0) * textureSample(decal_texture, decal_sampler, in.texcoord);
}
