# 023 — Fidelidade ao Word anotado do cliente (Draft Survey e MSC)

Origem: o cliente reprovou o BQS do MV LOCARNO por ter texto inventado pelos scripts
de template. Regra do projeto: **o Word anotado do cliente é o contrato; texto fixo
nunca é escrito pelo desenvolvedor.** Esta implementação cobre as fases 2 e 4 do
diagnóstico para Draft Survey e MSC (o BQS está na [019](../019-bqs/spec.md)).
Decisão do usuário: em toda questão em aberto, seguir o modelo do cliente.

## Oráculos gerados por script

O texto fixo esperado sai do Word do cliente por script versionado. O script confere
o SHA-256 da fonte antes de extrair e grava o oráculo em `templates/` (LF, UTF-8).

| Tipo | Script | Fonte (SHA-256) | Oráculo |
|---|---|---|---|
| Draft Survey | `scripts/build_draft_survey_model_text.py` | `tests/fixtures/reports/draft_survey/MV-PERSEUS-I.model.docx` (`3afd6eb8…`) | `templates/draft_survey.model-text.json` (185 parágrafos) |
| MSC | `scripts/build_msc_model_text.py` | `MSC Report - revisado.docx` (`837c43da…`) | `templates/msc.model-text.json` (162 parágrafos) |

- **Draft Survey**: as notas coloridas do cliente (vermelho, verde, laranja, azul e
  âmbar) saem; runs realçados em amarelo ou ciano viram o curinga `{*}`. Nota colada a
  um valor entra no curinga; nota isolada sai.
- **MSC**: os valores são texto comum no Word revisado. O script reaproveita
  `build_document_xml` de `scripts/build_msc_template.py` e **exige** que cada
  parágrafo do template, com os campos trocados por `{*}`, case por inteiro com o
  texto do cliente. Se um texto fixo do template divergir, a geração do oráculo falha.
- Trechos condicionais recebem `when`: no Draft, `intermediate`; no MSC,
  `last_attendance`, `sludge`, `grade_N` e `records_updated`.

## Critério do teste

`apps/worker/src/lib/modelTextFidelity.ts` lê os parágrafos do DOCX gerado na ordem
do documento e procura cada parágrafo do oráculo **inteiro e em ordem** (o `{*}`
aceita qualquer dado). Itens do sumário só casam com parágrafos que têm hyperlink
para um título. Normalização igual no Python e no TS: espaços colapsados e
pontilhados (`...`, `…`) reduzidos a `…`.

- `apps/worker/src/lib/draftSurveyFidelity.test.ts`: planilha de fixture pelo
  `buildDocxFromTemplate`, em carga e descarga, com e sem fase intermediária. A fase
  Final precisa ter as frases curtas do cliente.
- `apps/worker/src/lib/mscTemplateFidelity.test.ts`, bloco "texto do Word anotado do
  cliente": todas as seções opcionais ligadas e todas desligadas.

## Desvios registrados no oráculo

Cada correção do texto do cliente fica no campo `fixes` (ou `omitted`) do oráculo,
com motivo. Nenhuma frase foi escrita pelo desenvolvedor:

- erros de digitação do modelo: `Initermediate` → `Intermediate` e `Accordind` →
  `According`;
- `Draft readings: Draft readings:` repetido nas fases 4 e 5 do modelo → uma vez;
- nomes de partes atuantes do exemplo (Terminal’s, Buyer’s, Canpotex’s, Customs’) e
  a lista de participantes → curinga, porque vêm da planilha;
- entrada órfã "Draft Survey" do sumário → omitida;
- fotos: o modelo tem a seção "7. Photographic Report" depois das fases; o gerador põe
  "Photographic Report" dentro de cada fase desde 14/09/2026 (commit `28a5b35`).
  O oráculo registra a troca em `LAYOUT_OMITTED`/`LAYOUT_INSERTED`.

## Correções feitas

- Draft Survey, fase Final: "Sea water density" e "Ballast water and fresh water"
  voltam às frases curtas do cliente. O `build_draft_survey_template.py`
  sobrescrevia essas frases com o texto da fase Inicial.
- Sumário do Draft Survey: `Draft readings` e `Intermediate Draft details`, como no
  modelo (antes `Draft Readings` e `Intermediate Draft Details`).
- Frase de participantes: `ship’s command` com apóstrofo tipográfico, como no modelo.
- MSC: nenhuma divergência de texto fixo; só a cobertura do teste foi estendida.

## Trava antes do editor (Draft Survey e MSC)

Pedido do usuário em 09/12/2026: o Word precisa chegar ao Collabora pronto, como o
modelo do cliente. O que o operador editar depois, no Collabora, não é travado, e o
PDF continua sendo a conversão do Word aprovado.

Duas travas, que concordam campo a campo:

1. **Revisão dos dados** (`packages/core/src/extractor/client-model-fields.ts`,
   chamada por `validate()` e de novo em `advance()` das fotos): cada campo que o
   modelo imprime e está vazio é **erro**, com a célula de origem. Lado da
   inclinação/tipo da deflexão só quando o valor não é zero; fase intermediária só
   quando existe; grades do MSC só as marcadas; sludge só fora do serviço só de ROB.
2. **Word montado** (`apps/worker/src/lib/clientModelGate.ts`, no job
   `build_working_docx`, inclusive na atualização de fotos do MSC): o documento é
   conferido contra `templates/*.model-text.json` antes do upload. Recusa:
   - dado ausente: "—" (valor ausente dos builders) ou `{*}` vazio no Draft Survey;
   - texto fixo do cliente faltando ou fora de ordem;
   - restos de template (`{campo}`), `undefined`/`NaN`/`null`/`Invalid Date` e
     anotações do Word do cliente ("Capa C7", "DSfinal …").

   Falha da trava não é repetida pelo pg-boss (é determinística): vai direto ao
   dead-letter, e o editor mostra o motivo com "Voltar à revisão dos dados".

O oráculo marca o que o modelo admite: `when` (fase intermediária, cada parte
atuante, seções opcionais do MSC), `optional_slots` (participantes citados, lado e
tipo com valor zero), `blank_unless: "sludge"` (MSC só ROB imprime "—" na seção de
sludge), `manual_regions` (tabela "Last attendances") e `tolerated` (sufixo de fim
no dia seguinte do Draft Survey).

`clientModelGate.test.ts` remove cada campo das planilhas reais, um por vez, e exige
que a revisão bloqueie exatamente quando a trava recusaria o Word. Única diferença
aceita: lado e tipo da inclinação/deflexão, que só a revisão cobra (o modelo admite
o espaço vazio quando o valor é zero).

### Decisões tomadas sem o cliente (a confirmar)

- Viagem e purificadores do MSC deixam de ser aviso (decisão D-011 da 017) e passam
  a erro: o modelo os imprime.
- `shed`, `client`, `operator` (Draft Survey) e `surveyed_by` (MSC) passam a ser
  exigidos. As planilhas de exemplo os deixam em branco; o documento saía com "—".
- MSC só ROB: a seção de sludge continua saindo com "—" (comportamento anterior,
  sem pedido registrado do cliente).
- "Last attendances" (MSC): o sistema não lê os atendimentos anteriores. Com "Yes",
  a revisão avisa (não bloqueia) e a tabela chega ao editor com "—" para preencher.
- Fim do Draft Survey depois da meia-noite: o app escreve " on <data> (local time)";
  o modelo só mostra horários no mesmo dia.
- `delivered` vazio no Draft Survey saía em branco; agora sai "—" como os demais
  dados da tabela (e é barrado na revisão).
