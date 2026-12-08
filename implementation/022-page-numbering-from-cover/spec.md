# 022 — Numeração contada desde a capa e exibida após o sumário

Pedido de 08/12/2026 (com correção no mesmo dia): a numeração deve **contar desde a
capa**, mas o número só **aparece depois do sumário (Contents)**, em todos os
documentos. Substitui a decisão de numeração da
[021](../021-editor-page-numbering/spec.md) (Background mostrando 1).

- Capa = página física 1 e Contents = página 2: contadas, **sem número** no rodapé.
  O rodapé do Contents mantém contatos, bordas e links; a capa mantém o próprio
  layout de primeira página.
- O primeiro título numerado (alvo do primeiro item do sumário: `s1` no Draft
  Survey e no MSC, `bqs_s1` no BQS) começa nova seção em nova página, **sem
  reiniciar PAGE**, e mostra a página física (3 com capa e sumário de uma página).
- Os espaçadores vazios entre o sumário e esse título viram um único parágrafo
  mínimo que carrega a quebra de seção; o `pageBreakBefore` do título sai, para
  não criar página em branco.
- Mesma função (`numberPagesAfterContents`, core) nos geradores de Draft Survey,
  MSC e BQS e na adaptação ao abrir uma sessão do editor sem lock
  (`prepareWorkingToc`, publicação imutável com CAS). Documentos aprovados
  permanecem intactos.
- Documentos já divididos (formato da 021) só perdem o reinício `w:start` e
  qualquer PAGE restante nos rodapés da parte inicial. Documento já conforme é
  devolvido byte a byte igual.
- PAGEREF do sumário e a medição de páginas (Draft, MSC e BQS) usam a página
  física, que agora coincide com o número exibido.
