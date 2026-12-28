# BQS — contrato do modelo

## BQS v5 — texto do Word anotado do cliente, 09/12/2026

A fonte é o Word anotado do cliente, com SHA-256
`2d847bfea159fe4ea672c57a5e60d2f0d8987c6a126287193ed0557f3d2a9a87`. Cada
cor tem um papel:

| Marcação no Word | Significado | Tratamento |
| --- | --- | --- |
| Realce amarelo | Dado da planilha | Vira campo `{…}` |
| Realce ciano | Texto condicional de carga/descarga | `cargo_direction` / `cargo_preposition` |
| Fonte vermelha | Endereço de célula ou instrução | Removido |
| Demais runs | Texto fixo | Copiado literalmente, com negrito, itálico e sublinhado |

A [025](../implementation/025-homologacao-word/spec.md) refaz a capa, os
contatos, o sumário e a diagramação do corpo conforme a referência. O arquivo
`scripts/bqs_v5_layout.py` aplica a geometria no gerador da v5. Cada uma das
quatro tabelas de medição continua editável, com 13 colunas, calados,
cabeçalhos em dois níveis, água livre e totais. As fotos ficam em pares,
292 × 219 px nos tanques e 302 × 227 px na amostragem a 96 dpi. Apenas
cabeçalhos de dados se repetem. As versões anteriores permanecem intactas.

O contrato de extração continua o da v4 com casas livres em `Capa!C53:C54`.
As calibrações aceitam os códigos explícitos `N/A` e `N/I`. Se o leitor
converter o resultado textual da fórmula conhecida em data inválida, o motor
confere a expressão e o endereço da leitura de fechamento no mesmo layout
antes de restaurar `N/A`. Na ausência de temperatura do tanque de overflow,
calado da barcaça, lacre ou calibração do termômetro, a revisão exibe um aviso
e o Word identifica o campo com `Not reported`. O valor zero permanece numérico.

| Valor no Word | Formato |
| --- | --- |
| `report_date_long` (capa) | "November 14th, 2026" |
| `*_date_long` (corpo) | "November 13th", sem ano, como no modelo |
| Diferenças e percentuais | Sinal separado: "+ 6.231", "- 0.419"; zero sem sinal |
| `cover_vessel_name_bare` | Nome sem o prefixo "MV", que o texto já traz |
| `client_upper` | Cliente em maiúsculas (`Capa!C4`) |
| `cargo_direction`, `cargo_preposition` | load → "bound to"; discharge → "loaded in"; outro → "—" |

Frases dos modelos anteriores que não existem no Word do cliente foram
eliminadas, e o teste `bqsV5Fidelity.test.ts` impede que voltem: "Cargo
route", "Bunkering commenced", "Surveyor's final remarks", "Attachment
references", "The vessel {…}", "delivered by" e "were recorded on".

Reproduza com `scripts/build_bqs_template_v5.py --source <Word anotado>` e
`scripts/build_bqs_spec_v5.py`. A migração `0034` cadastra a spec v5 sem
ativá-la.

## BQS v4 da segunda revisão de 01/12/2026

O novo XLSX tem SHA-256 `be9744b7445d93e6c2d47982b0ad399e9e2d23276d272bcd09cbb175035f6a49`.
O Word anexado tem o mesmo SHA-256 do Word da v3. O modelo reutiliza o layout
e preenche os campos de abertura e fechamento que já existiam no texto.

| Destino | Origem em `Barge` |
| --- | --- |
| Sondagem inicial de dez tanques, totais IN VAC e IN AIR | `B20:N29`, `M30` e `N30` |
| Sondagem final de dez tanques, totais IN VAC e IN AIR | `B39:N48`, `M49` e `N49` |
| Declarações e diferenças por etapa | Abertura `M32:M33` e fechamento `M51:M52`. Diferença = medido IN AIR − declarado. Se faltar o valor declarado, a diferença fica em branco no Word. Zero é um valor explícito. |
| Figuras finais da transferência | `M53:M55` para declarado pela barcaça, medido pelo surveyor e diferença |
| Calado, banda e correção de trim no fechamento | `C36`, `F36`, `I36` e `L36` |
| Densidades BDN | `B55` a 15 °C e `E55` a 20 °C |
| Fluxômetro | Abertura `K16`, fechamento `K35`, tipo `D58`, calibração `D59`, lacre `D60`, quantidade `M58` |
| Termômetro | Tipo `D62`, calibração `D63`, lacre `D64` |

O cabeçalho de fechamento e as duas linhas de total identificam cada layout.
A planilha de oito tanques usa as referências da v3 e mantém os campos de
declaração por etapa disponíveis para preenchimento no Word. A proteção contra
totais parciais do navio continua aplicável. A cópia conferida da nova planilha
inclui as linhas 53–77 nos três totais `Vessel!H78`, `K78` e `L78`.

Reproduza a spec e o Word com `scripts/build_bqs_spec_v4.py` e
`scripts/build_bqs_template_v4.py`. A migração `0033` cadastra a spec v4.

Desde a implementação 024, relatórios congelados no contrato v3 também reconhecem a aba expandida pelos rótulos em B35, F30 e F49. Nesse caso, usam as coordenadas acima e o Word v4 para preencher as quatro declarações e diferenças. Os modelos originais v3 e v4 diferem apenas nesses quatro campos do corpo. As versões de relatório e os documentos salvos permanecem intactos. A planilha original de oito tanques continua a usar o Word v3.

## BQS v3 de 01/12/2026

O arquivo **Bunker Qauntiy Survey - Atualizado.xlsx** tem SHA-256
`74fafa8918c9d458f7eee49c54dc457cdf731346e2f652ecdffd5680fb3ffe37`.
O Word de referência **Bunker Quantity Survey - Report (1).docx** tem SHA-256
`2d847bfea159fe4ea672c57a5e60d2f0d8987c6a126287193ed0557f3d2a9a87`.
O Word contém os dados e as fotos de outro caso. Os exemplos de preenchimento e
as referências a células orientam o mapeamento. Os dados da prévia vêm da
planilha da vistoria.

| Destino no relatório | Origem e regra |
| --- | --- |
| Capa e particularidades | Referência `Capa!C10`, porto `C11`, conclusão `C15`, navio `C19`, bandeira, registro, indicativo, IMO, tipo, ano e LOA em `C20:C26`. |
| Contatos | Surveyor `Capa!C17`, comandante e chefe de máquinas `C32:C33`, fornecedor `C42`, inspetor `C47`, cliente e operador `C59:C60`. |
| Contexto da carga | Operação, descrição e porto em `Capa!C27`, `C28` e `C30`. `C29` é função de `C27`. O texto usa **bound for** e **loaded in** conforme a operação após a revisão. |
| Horários da vistoria | `Time Log!D:F` localizado pelos rótulos de `A16:A36`. O embarque usa `D20:E20`. O início e o término do abastecimento usam os eventos das linhas 27 e 28, com datas independentes. |
| Sondagem inicial do navio | Responsável `Capa!C34`. Logbook, abertura IN AIR, diferença e percentual em `C36:C39`. Diferença = abertura − logbook. Percentual = diferença ÷ logbook × 100, já em pontos percentuais. A geração confere o valor armazenado quando disponível e aplica a mesma fórmula quando falta o resultado de C39. Com logbook zero, o percentual fica indefinido. |
| Temperaturas e densidade do navio | Armazenamento, serviço, decantação, transbordo, praça de máquinas e água do mar em `Capa!C49:C54`. Temperatura de referência e densidade em `C56:C57`. |
| Termômetro e medidor da barcaça | Tipo do termômetro em `Barge!D54`, calibração em `D55` e lacre em `D56`, conforme os rótulos da planilha. As anotações D55/D56 do Word estão invertidas. Leituras `K16` e `K31` vazias exibem **Out of order**. Uma leitura numérica zero aparece no relatório. |
| Figuras finais | Abertura `Vessel!M45`, fechamento `M78`, BDN, recebido, diferença e percentual `L83:L86`. Em `M84` consta a unidade MT. O percentual final usa o recebido como denominador. |
| Tabelas nativas | `Vessel!A20:M44` e `A53:M77`, `Barge!B20:N27` e `B35:N42`. Em linha desocupada, os padrões Nil e zero de água podem ficar preenchidos. Linhas identificadas preservam zeros. Uma linha com medidas precisa identificar o tanque. |

O fingerprint `Capa!B18 = VESSEL DETAILS` distingue a planilha revisada.
O porto simples da capa tem uso distinto da localização operacional composta
em `Vessel!I9`. A conferência mantém a coerência de navio, chefe de máquinas,
conclusão e quantidades. Datas saem em DD/MM/YYYY, horas em HH:mm e os ajustes
do operador têm precedência. As relações e a posição das cinco áreas de
fotos e das 21 entradas de sumário vêm do modelo Naabsa aprovado. As três
quantidades em `Barge!M45:M47` se referem à transferência inteira e aparecem em
**Final figures**. As seções 4.5 e 5.2 mantêm as medições por etapa.

O original incluía `Vessel!H78`, `K78` e `L78` com somas de 60 a
77. A cópia conferida usa 53 a 77 nas três fórmulas e mantém `M78` e
`L83:L86`. Quando o cache de `Vessel!L78` confirma o subtotal da fórmula
`SUM(L60:L77)`, o BQS v3/v4 usa a soma completa dos tanques, de 53 a 77.
Relatórios já extraídos recuperam esse total da planilha original antes dos
ajustes do operador. A auditoria continua conferindo os totais com as tabelas.

A IA só compara a quantidade pelo fluxômetro quando há leituras de abertura e
fechamento e o instrumento não está marcado como indisponível.

Para reproduzir a spec e o template, execute `python scripts/build_bqs_spec_v3.py`
e `python scripts/build_bqs_template_v3.py` na raiz do projeto. O segundo
altera apenas `word/document.xml` do pacote v2. A migration 0032 registra
a v3 para ativação após homologação. As versões congeladas 1 e 2 continuam
disponíveis para os relatórios existentes.

## Padrão visual vigente do BQS v2 — 16/11/2026

O usuário determinou que o BQS use o design dos demais relatórios. O conteúdo
continua derivado do Word BQS, mas os componentes visuais compartilhados vêm
de `msc.clean.docx`, com a tabela de contatos também presente no Draft Survey.
`scripts/build_bqs_template_v2.py` aplica `scripts/bqs_naabsa_layout.py` depois
de parametrizar o Word BQS. Originais, mapeamento, cálculos e revisões salvas
permanecem preservados. O novo layout é aplicado na montagem de documentos.

- Capa: Tahoma 18 pt (Survey Report), 11 pt (serviço), 20 pt (navio),
  10/10,5 pt (referência e metadados). Blocos e espaçadores nativos do MSC.
- Contatos: título 12 pt com faixa DEEAF6; grid 2694/6281 twips, divisórias
  internas de 0,5 pt; Tahoma 10 pt, empresa em negrito e pessoa em parágrafo
  separado. Quatro linhas BQS, incluindo fornecedores.
- Corpo: Calibri 11 pt, títulos principais 12 pt e subtítulos 11 pt. Espaço
  de 11 pt antes/5 pt depois corresponde à separação de blocos do MSC.
- Cabeçalhos e rodapé: partes nativas do MSC, logo e campo PAGE preservados.
  A4; top 1418/right 849/bottom 567 twips; left 1134 na primeira seção e
  993 nas seguintes; distâncias de cabeçalho/rodapé 709 twips.
- Tabelas de sondagens: dados e 13 colunas preservados, Calibri 7 pt, largura
  máxima 9923 twips. Demais tabelas Calibri 10 pt. As duas tabelas compactas
  de densidade permanecem com sua introdução e cabeçalho na mesma página.
  Seções usam uma coluna.
- Tahoma, Calibri, Times New Roman, Cambria e a fonte original do cabeçalho
  (GeoSlab703/Sitka Small) incorporadas a partir das fontes
  já presentes no template MSC, evitando substituição no Collabora.
- PutFile conserva essas fontes da revisão BQS anterior quando o CODE as
  omite ao salvar. Conteúdo e formatação recebidos do editor permanecem
  intactos; publicação continua imutável e protegida por CAS. BQS anteriores
  sem fontes incorporadas e outros tipos mantêm o comportamento existente.
- 21 âncoras de navegação, cinco áreas de fotografia e controles manuais BQS
  preservados. Troca de fotos não aplica retrospectivamente novos estilos.
  Estilos renomeados pelo CODE são associados pelo nome e tipo aos estilos
  já salvos, apenas nos blocos de fotos importados, preservando a centralização
  da capa e as definições editadas do documento.

Regressão do padrão: `tests/templates/test_bqs_layout.py`, testes BQS do worker
e `scripts/validate-bqs-layout.mts` no conversor de destino. O último usa
somente dados sintéticos e testa fotos, ausência de fotos, duas gravações
nativas, troca de fotos e preservação de edição. Estado de publicação em
`implementation/019-bqs/deployment.md`.

## Contrato histórico do BQS v1

Versão 1, slug explícito `bqs`, contrato de extração 2, sem variantes.

## Autoridade e origem

O modelo foi reconstruído de um PDF fornecido pelo cliente, com autorização,
pois o DOCX original não estava disponível. Não há alegação de identidade de
pixels. Foram preservados idioma inglês, identidade visual NAABSA, capa,
sumário, sondagens, figuras finais, áreas de fotografia e anexos editáveis.

Insumos originais, hashes e mapa com valores reais ficam no diretório privado
de evidências. Este repositório público distribui apenas o contrato de células,
o template sem dados e a fixture inteiramente sintética
`tests/fixtures/planilhas/bqs/synthetic.xlsx`, reproduzida sem ler arquivos de
cliente por `scripts/build_bqs_synthetic_fixture.mjs`.

## Contrato dos dados

- 95 campos escalares, quatro tabelas (12/12 linhas de navio e 10/10 de barcaça),
  17 eventos no Time Log e dados de amostragem. Sem descarte de linhas zeradas.
- Toda célula e âncora de campo reside no spec. A leitura dinâmica adicional
  do Time Log está documentada no mapa; o motor compartilhado não contém células BQS.
- Override confirmado: `vessel_close_start=19:10`, pois `Time Log!E28=19;10`.
  O arquivo original não foi corrigido silenciosamente.
- Cache ausente não vira zero. Fórmulas com resultado zero/false preservam o cache.
- Totais IN AIR e IN VAC reconciliados com as linhas; diferenças de recebimento,
  entrega, BDN e logbook reconciliadas sem arredondamento intermediário.
- `delivery_difference_pct` já está em pontos percentuais. Formatar uma vez.
- O adapter não recalcula tabelas físicas de calibração nem valida independentemente
  o VCF. Preserva os resultados calculados da planilha e confere suas agregações.
- Por padrão: massas/volumes 3 casas, densidades/VCF 4, calados 2, temperatura 1
  nas tabelas; datas DD/MM/YYYY e horários HH:mm. Precisões escalares revisadas
  seguem o contrato existente de precedência do sistema.

## Word e fotografias

O template `bqs.clean.docx` é reproduzido por `scripts/build_bqs_template.py`
com python-docx. A4; Arial; logo do repositório; tabelas nativas com cabeçalhos
repetidos, linhas não divisíveis e margens compactas; sumário com hyperlinks,
bookmarks e campos PAGEREF. Rodapé com campo PAGE. Não contém macros.

Os dados ausentes usam 17 controles `bqs_manual_*`, inicialmente “—”. O usuário
confirmou que serão preenchidos posteriormente. Nomes e destinos estão no mapa.
Não inventar cliente, bandeira, IMO, dimensões, contatos ou protestos.

| Controle de fotografia | Destino | Regra |
|---|---|---|
| `bqs_photos_cover` | Capa | zero ou uma foto |
| `bqs_photos_sounding_tables` | 4.2 | galeria em duas colunas |
| `bqs_photos_vessel_tanks` | 7.1 | galeria em duas colunas |
| `bqs_photos_barge_tanks` | 7.2 | galeria em duas colunas |
| `bqs_photos_sampling` | 7.3 | galeria em duas colunas |

Ordem da alocação preservada, orientação normalizada e proporção preservada;
crop explícito do operador aplicado antes. Galeria ímpar mantém a última foto.
Foto opcional não alocada difere de download/decodificação de foto alocada com falha.
Falha, slot desconhecido ou foto pendente bloqueiam a montagem.

Atualizar fotos substitui apenas os cinco controles identificados, preservando
as demais edições, e elimina relações e bytes antigos sem referência no pacote.
Ausência/duplicação de controle bloqueia a atualização para preservar o documento.
As verificações existentes de lock, revisão, geração e alocação continuam em uso.

O sumário é medido no PDF real pelo mesmo motor usado para conversão, em até
três passagens. Capa maior que uma página ou páginas ambíguas bloqueiam a saída.
Depois da aprovação, o snapshot salvo é convertido sem reconstrução. Uma guarda
BQS confere o sumário no PDF e solicita correção no editor se ele ficou desatualizado.

## Reprodução e aceite

Recrie o contrato com `python scripts/build_bqs_spec.py`, o template com
`python scripts/build_bqs_template.py` e a fixture com
`node scripts/build_bqs_synthetic_fixture.mjs`.

Os testes cobrem extração, diferenças aritméticas, cache zero/false, campos
manuais, fotos, atualização preservando edição, paginação e cadastro inativo.
A fixture contém intencionalmente um horário inválido para verificar o override.

A validação local de Word e PDF não substitui a homologação no Collabora/WOPI.
Consulte `implementation/019-bqs/deployment.md` para o estado no destino.
A migration 0029 cadastra tipo/spec sem ativação. O cadastro legado
`bunker_surveyor` permanece independente.
