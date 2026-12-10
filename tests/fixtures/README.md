# tests/fixtures

Fixtures compartilhadas dos testes (PRD §7/§11).

- Planilhas `.xlsx` sintéticas e reais para o extractor (implementação 003).
- Specs JSON de exemplo (válidos e inválidos) para `validateSpec`.
- Demais insumos determinísticos de teste.

## Insumos reais do cliente — Draft Survey (1º tipo)

Recebidos em 2026-06-23 (PRD §15). Estrutura:

| Caminho | Conteúdo |
|---|---|
| `planilhas/draft_survey/draft_survey.real.v1.xlsx` | Planilha-modelo pré-moldada real (dados de exemplo "HG ANTWERP") |
| `specs/draft_survey.v1.json` | Spec real do `draft_survey` (contrato v2: multi-aba, `variant_source`, `tables`) |
| `reports/draft_survey/MV-PERSEUS-I.model.docx` | Relatório final modelo, anotado célula a célula |
| `reports/draft_survey/cliente-instrucoes.md` | Transcrição do e-mail + decisões de produto |
| `reports/draft_survey/field-map.md` | Mapa reconciliado célula → seção do relatório |

> ⚠️ O spec `draft_survey.v1.json` mira o **contrato v2** do schema (multi-aba). O `validateSpec`
> e o extractor atuais são v1 (aba única) — precisam ser estendidos antes de validar/extrair este
> spec (ver `implementation/003 .../tasks.md`, T-013..T-016).

## BQS — planilha real anonimizada (layout v4/v5)

| Caminho | Conteúdo |
|---|---|
| `planilhas/bqs/bqs.real.v4.xlsx` | Amostra atualizada do cliente (`Bunker Qauntiy Survey - Atualizado (1).xlsx`, SHA-256 `be9744b7…`), anonimizada por `scripts/build_bqs_real_fixture.mjs` |

O script preserva células, fórmulas, valores em cache e formatos. Ele troca só pessoas,
navio, barcaça, IMO, indicativo de chamada e metadados do arquivo, e falha se algum desses
textos sobrar. A extração com a spec v5 é idêntica à da original, exceto por esses campos.
A original fica fora do repositório. Ela deixa em branco cliente, operador, calibrações do
fluxômetro e do termômetro e o lacre do termômetro; os testes completam esses dados.
