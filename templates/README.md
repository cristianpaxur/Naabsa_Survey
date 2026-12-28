# DOCX templates

## BQS

A v5 usa `bqs.v5.clean.docx`, montado por `scripts/build_bqs_template_v5.py`
a partir do Word anotado do cliente. O texto fixo é copiado literalmente e os
trechos destacados viram campos. `bqs.v5.model-text.json` guarda o texto
esperado de cada parágrafo para o teste de fidelidade. Não edite o texto da v5
à mão; altere o Word do cliente e rode o script de novo.

A v4 usa `bqs.v4.clean.docx` e `scripts/build_bqs_template_v4.py` para
preencher os quatro campos de abertura e fechamento da barcaça no modelo v3.

A v3 usa `bqs.v3.clean.docx` e `scripts/build_bqs_template_v3.py`. O
script adapta o corpo do modelo Naabsa v2 aos campos da revisão de dezembro.
A versão de cada relatório determina qual modelo o worker usa.

O modelo v2 é `bqs.v2.clean.docx`, derivado do Word BQS fornecido pelo
usuário. Desde a revisão de 16/11/2026, a capa, contatos, fontes, cabeçalhos,
rodapé e margens seguem o MSC. Reproduzir com `scripts/build_bqs_template_v2.py
--source <Word BQS original>`; o script usa `bqs_naabsa_layout.py` e o template
MSC versionado. O contrato completo está em `bqs.artifact.md`.

Os arquivos abaixo de v1 são mantidos para os relatórios anteriores:

`bqs.clean.docx` is reconstructed from the client PDF because no Word source
was available. The user explicitly authorized this route. It contains native
Word tables, manual content controls, photo areas and a measured table of
contents. See [bqs.artifact.md](bqs.artifact.md) for the complete contract,
synthetic fixture, reproduction commands and destination acceptance limits.

Rebuild with Python: `scripts/build_bqs_template.py`. Recreate the public test
workbook using `node scripts/build_bqs_synthetic_fixture.mjs`. Malformed times
require explicit overrides, never silent edits to the XLSX.

`msc.clean.docx` is derived from the approved MSC Word reference, with its
styles, native numbering, table geometry, headers, footer and photograph
prototypes retained. `msc.artifact.md` is the tracked execution contract,
slot map, source-example inventory and package-preservation evidence. Its
examples are QA data and must never become fallback values in real reports.

## Reproduce the MSC template

Keep the original reference unchanged. The default source path is
`C:/Users/CristianPaxur/Downloads/MSC Report - revisado.docx`. A copy at another
location can be supplied with `--source`, but must have the same SHA-256:

```text
837c43da11ec830b2d11d26c5a2c2b533c8a7d7a05fc2e5b264a9a933fe7fcd0
```

Use the Python runtime returned by Codex's `load_workspace_dependencies`
tool. The builder requires `lxml` in that runtime and uses the standard
library for ZIP packages, hashing and JSON. The following verified runtime
path is specific to the current Windows host; adjust it for another host.
Run these commands from the repository root in PowerShell:

```powershell
$mscPython = 'C:\Users\CristianPaxur\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
& $mscPython 'scripts\build_msc_template.py'
```

To use the same approved reference from another location:

```powershell
& $mscPython 'scripts\build_msc_template.py' --source 'C:\path\MSC Report - revisado.docx'
```

The script verifies the source hash and structural checkpoints, edits copied
OOXML text in place, writes `templates/msc.clean.docx`, and refreshes the
generated evidence in `templates/msc.artifact.md`. It requires the tracked
artifact contract to exist. It does not read an ignored temporary manifest.
Only `word/document.xml` and three documented nonvisual template-metadata
parts may change; the other 62 package members are verified byte-identical.
The retained source is checked again after the build.

The current reproducible template SHA-256 is:

```text
953bb17bd63576a9c1127dfa7bd2b166b83da148b29d202c798152bb57836056
```

The builder is idempotent for this reference. If the source changes, review
and update the source contract and slot map before changing the hash guard.

## Optional visual QA

Create separate temporary copies to compare the sanitized reference with a
template filled using source examples:

```powershell
& $mscPython 'scripts\build_msc_template.py' `
  --sanitized-output 'tmp\msc-template-qa\source-sanitized.docx' `
  --example-output 'tmp\msc-template-qa\source-filled-template.docx'
```

These copies are for validation only. The latest recorded Word comparison
passed all nine pages with exact pixels at 144 DPI. The report builder must
fill the documented slots with effective report data and replace or remove
the photograph prototypes before producing a real report.

## Texto fixo do cliente (Draft Survey e MSC)

`draft_survey.model-text.json` e `msc.model-text.json` guardam o texto fixo de
cada parágrafo do Word anotado do cliente, com `{*}` no lugar dos dados. São o
oráculo de `draftSurveyFidelity.test.ts` e `mscTemplateFidelity.test.ts`: cada
parágrafo precisa aparecer inteiro e na ordem no DOCX gerado. Não edite os JSON
à mão. O Draft tem uma única seção fotográfica antes de Attachment. A capa e
os quadros de leitura permanecem nos locais originais. Recrie o DOCX e o texto
de referência da raiz do repositório com os comandos abaixo.

```powershell
python -I scripts\build_draft_survey_template.py
python -I scripts\build_draft_survey_model_text.py
python -I scripts\build_msc_model_text.py --source 'C:\path\MSC Report - revisado.docx'
```

Os scripts conferem o SHA-256 da fonte (`3afd6eb8…` para o Draft Survey, a
fixture `tests/fixtures/reports/draft_survey/MV-PERSEUS-I.model.docx`, e
`837c43da…` para o MSC). Cada desvio do texto do cliente fica registrado no
campo `fixes` ou `omitted` do JSON, com motivo. Ver
[implementation/023](../implementation/023-client-model-fidelity/spec.md).

O worker também lê esses JSON em produção (`Dockerfile.worker` os copia): antes de
publicar o Word de trabalho, `clientModelGate.ts` confere o documento montado contra
o oráculo e recusa dado ausente ("—" ou campo vazio), texto fixo faltando e restos de
template. Os campos `when`, `optional_slots`, `blank_unless`, `manual_regions` e
`tolerated` dizem o que o modelo admite em cada relatório; também são gerados pelos
scripts.
