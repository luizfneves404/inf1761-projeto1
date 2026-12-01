#import "@preview/ilm:2.1.1": *

#set text(lang: "pt")

#show: ilm.with(
  title: [Projeto 3: Animação e técnicas de renderização],
  authors: "Luiz Felipe Neves Batista - 2311024",
  date-format: "[day]/[month]/[year]",
)

= Introdução

O projeto usa a cena do Projeto 2 e acrescenta quatro coisas: MSAA (técnica de fidelidade), a luminária com um movimento novo, sombra planar com stencil e reflexão de ambiente.

O código é em TypeScript com WebGPU, sobre o grafo de cena do professor. A página é `projeto3.html`.

= Cena base

É a mesa do Projeto 2 (tijolo, bola com textura, bola vermelha e papel), agora sobre um chão, com uma luz pontual. A câmera usa arcball.

Uma mudança nos shaders do professor: os vetores da luz e da visão agora são interpolados sem normalizar e normalizados no fragmento. Antes, o brilho especular no chão aparecia fora do lugar, porque os triângulos do chão são grandes.

= MSAA

== Implementação

A cena é desenhada numa textura com 4 amostras por pixel, que depois é resolvida (média das amostras) para a tela. A tecla `m` troca entre 1 e 4 amostras.

O alvo usa formato sRGB. Assim a média é feita em luz linear, e as cores das texturas e do céu ficam corretas.

== Qualidade

#figure(image("p3_msaa_1x.png", width: 80%), caption: [MSAA 1×.])

#figure(image("p3_msaa_4x.png", width: 80%), caption: [MSAA 4×, mesma vista.])

#figure(
  grid(
    columns: 2,
    gutter: 1em,
    image("p3_msaa_1x_zoom.png", width: 100%), image("p3_msaa_4x_zoom.png", width: 100%),
  ),
  caption: [Quina da mesa ampliada: 1× à esquerda, 4× à direita.],
)

Com 4×, as bordas dos objetos deixam de ter "escadinha". Os pontos claros na junta da perna com o tampo ficam mais fracos. O interior dos objetos não muda. O MSAA não melhora o serrilhado dentro de uma textura.

== Desempenho

A memória dos anexos sobe de cerca de 2,9 MB para 11,5 MB. O shader de fragmento continua rodando uma vez por pixel. Ver a seção "Desempenho" para os tempos.

= Luminária com movimento novo

== Implementação

A luminária do professor fica sobre a mesa. Com `d` e depois `r`, ela "lê o papel": dá três pulinhos até o papel, gira para ficar de frente, lê duas linhas e dá um pulo de alegria com uma volta inteira. Apertar `r` de novo faz o movimento inverso.

Foram usados só `Movement`, `Animation` e interpolação linear e de Hermite, como no código do professor. O caminho é calculado a partir da posição do papel.

== Resultado

A luminária aparece parada na Figura 2. O movimento está no vídeo.

O arco dos pulos usa Hermite, então a subida e a descida emendam sem quina. A luminária não gira e anda ao mesmo tempo, porque isso entortaria o caminho.

O custo é desprezível: poucas multiplicações de matriz por quadro.

= Sombra planar com stencil

== Implementação

A sombra usa o stencil buffer: uma memória extra com um número por pixel, que serve para marcar partes da tela. Cada quadro é desenhado nesta ordem:

+ Os objetos, normalmente, sem o chão.
+ Os objetos de novo, achatados no chão por uma matriz que projeta cada ponto a partir da luz. Essa passada não pinta nada na tela: só marca com 1, no stencil, os pixels onde a sombra cai.
+ O chão, só com a luz ambiente, em toda parte.
+ O chão de novo, com a luz completa, só nos pixels que não foram marcados. O teste de profundidade "igual" faz essa passada repintar apenas o próprio chão.

Assim, a parte marcada fica só com a luz ambiente, e essa é a sombra. A tecla `s` liga e desliga a sombra.

== Qualidade

A sombra da mesa e da luminária aparece no chão na Figura 2.

A borda da sombra é limpa, sem z-fighting, e onde duas sombras se cruzam o chão não fica mais escuro. A sombra tem a cor do chão sem a luz direta, não preto.

Limites: a sombra só cai no chão (não no tampo da mesa), tem borda dura e um objeto não faz sombra em outro.

== Desempenho

A cena é desenhada duas vezes por quadro, mais duas passadas do chão. Ver a seção "Desempenho".

= Reflexão de ambiente

== Implementação

O fundo é um skybox com a imagem `skybox.jpg` do professor. Ele é desenhado primeiro, sempre centrado na câmera. No chão há uma esfera espelhada que usa a direção refletida para ler o mesmo cubemap. A luz foi posta na direção do sol da imagem.

== Qualidade

A esfera espelhada e o céu aparecem na Figura 2.

O reflexo acompanha o fundo ao girar a câmera. A mesa ao lado não aparece no espelho, porque o método supõe que o ambiente está muito longe.

O céu de fundo fica borrado: cada face da imagem tem só 200×200 pixels, esticados na tela. No espelho isso não aparece, porque lá a imagem fica menor.

== Desempenho

Custa uma leitura de textura por pixel da esfera e uma passada simples para o fundo. Não foi medido à parte.

= Desempenho

Tempo de GPU por quadro, no Chromium com Vulkan, numa GPU AMD, canvas de 600×600:

#table(
  columns: 3,
  [], [sem sombra], [com sombra],
  [MSAA 1×], [3,35 ms], [3,63 ms],
  [MSAA 4×], [3,87 ms], [4,53 ms],
)

O valor oscila bastante, mais ou menos do tamanho das diferenças da tabela. Então ela não serve para comparar as técnicas. O que dá para dizer é que, com tudo ligado, o quadro usa uns 4,5 ms dos 16,7 ms disponíveis a 60 FPS: nesta cena, nenhuma técnica pesa.

Para comparar, no emulador de GPU do Chromium (SwiftShader, que roda no processador): 12 ms sem nada, 84 ms com sombra, 407 ms com MSAA e 658 ms com os dois. Sem GPU de verdade, as duas técnicas pesam muito.

= Conclusão

As quatro partes funcionam juntas na mesma cena (Figura 2), e numa GPU real a cena mantém 60 FPS usando cerca de 27% do tempo disponível por quadro.

= Links

Link do vídeo de demonstração: #link("https://drive.google.com/file/d/1yjECyoPX9JA7jf1gCldh7CKDn2S0Waqd/view?usp=sharing")

Link do repositório: #link("https://github.com/luizfneves404/inf1761-projeto1")

= Uso responsável de ferramentas de IA

O código e o relatório foram escritos com o auxílio de ferramentas de IA generativa, de forma responsável e com supervisão do autor, que se responsabiliza pelo projeto. As mesmas ferramentas foram fonte rica de aprendizado durante a produção do trabalho.
