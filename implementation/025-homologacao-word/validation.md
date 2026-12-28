# 025 · Homologação técnica de 28/12/2026

## Resultado

A versão funcional [4ae0fdd](https://github.com/cristianpaxur/Naabsa_Survey/commit/4ae0fdd57957383b6e6a64f5c1c081b62a300758) passou na [verificação da candidata](https://github.com/cristianpaxur/Naabsa_Survey/actions/runs/52402951775) e na [verificação da main](https://github.com/cristianpaxur/Naabsa_Survey/actions/runs/52404237567). O Dokploy publicou worker e web da mesma revisão. A aplicação respondeu HTTP 200 na raiz e em `/api/health`. Os logs confirmaram o site inicializado e o worker consumindo as filas de Word, prévia, PDF, planilhas e fotos.

A v5 foi cadastrada pela migração 0034, mantendo o BQS na v4. A ativação ocorreu às 20h07 de Brasília, depois das provas no servidor. O cadastro e a troca da versão ativa foram transações distintas. A leitura pela API confirmou a v5, seguida por outra geração completa de oito páginas. A conferência posterior encontrou a 0034 registrada com o checksum esperado e um único evento `bqs_v5_activated` na auditoria.

| Modalidade | Versão ativa antes e depois | Relatórios anteriores |
| --- | --- | --- |
| BQS | 4 → 5 | 21, sendo 1 na v1, 7 na v2, 1 na v3 e 12 na v4 |
| Draft Survey | 7 → 7 | 57 |
| MSC | 14 → 14 | 38 |

Para os 116 registros, compararam-se os conjuntos ordenados de IDs e versões, revisões do Word, referências dos documentos em edição e aprovados e caminhos dos PDFs. As duas assinaturas de conferência permaneceram iguais. A checagem encontrou zero sessões WOPI bloqueadas, zero trabalhos ativos, pendentes ou em repetição e nenhuma falha da fila nos dez minutos anteriores à leitura. Nenhuma vistoria de demonstração foi persistida no ambiente de produção.

## Testes no servidor

Antes da publicação, uma cópia verificada da candidata usou o conversor Collabora do ambiente. Depois da publicação, os 77 arquivos TS e JSON de execução conferidos e os três modelos DOCX da imagem instalada coincidiram com a revisão testada. O segundo ensaio usou os módulos reais do worker e as especificações de produção do Draft v7, MSC v14 e BQS v5, este ainda inativo. O armazenamento das amostras era descartável, sem gravar documentos ou enfileirar trabalhos reais.

| Ensaio | Imagens com capa | Páginas | Resultado |
| --- | ---: | ---: | --- |
| BQS, dez tanques, códigos de calibração | 21 | 8 | Paginação conferida, N/A e N/I preservados |
| MSC, galeria completa | 31 | 9 | Títulos com fotos e anexos ao final |
| Draft com participantes sem pesos | 7 | 7 | Valores ausentes sem peso inventado |
| Draft em fundeadouro, sem intermediária | 4 | 6 | Sem texto de atracação ou fase inexistente |

As quatro amostras passaram pelas verificações de conteúdo do cliente, quantidade de imagens, PDF e ausência de páginas em branco. O teste exige resposta do Collabora configurado. Para reproduzir em uma cópia local com as dependências do projeto e os binários do worker, execute na raiz com uma URL de conversão de teste configurada.

```sh
./apps/worker/node_modules/.bin/tsx scripts/verify-model-runtime.mjs
```

O script usa as especificações locais. Para a segunda prova no servidor, foram usadas cópias temporárias das versões cadastradas e `MODEL_RUNTIME_DIR=/app`. Os diretórios temporários da homologação foram removidos.

Também foram remontadas em memória as duas vistorias de Draft das capturas, com suas planilhas, ajustes e fotos do armazenamento privado. A montagem leu os originais, descartou gravações de cache e converteu as cópias sem salvar, substituir ou aprovar relatórios. A primeira produziu capa e 22 fotos na galeria. A segunda produziu capa e 16 fotos. Ambas geraram Word e PDF de sete páginas. Conferiram-se os marcadores das fases e a posição de Photographic Report antes de Attachment. Uma revisão 9 já existente permaneceu intacta.

## Conferência local

- O conjunto da versão funcional passou em 1.125 testes comuns, oito testes de referência, seis integrações explícitas de LibreOffice e cinco testes Python de modelo. As duas atualizações de referência do Draft correspondem à posição das fotos. O primeiro CI apontou a ausência do formato de data numa amostra de teste da revisão. A versão corrigida passou na checagem de tipos sem cache e no CI.
- Foram compilados os dois Dockerfiles e o web sem a pasta de testes. O ensaio de navegador usou Chromium, Next compilado, PostgreSQL 17.12 descartável, pg-boss e o worker real, com autenticação, REST e armazenamento Supabase simulados. O Collabora CODE local testou edição, salvamento e aprovação. No MSC e BQS v5 houve ainda reabertura e substituição de foto. O salvamento redundante de saída do editor preservou a prévia. As alterações reais seguiram criando revisões.
- Com o editor indisponível, BQS v5 e v3, MSC e os dois casos de Draft permitiram baixar a cópia salva, conferir a prévia e aprovar o PDF. Os arquivos aprovados coincidiram com a cópia salva e a prévia. A falta de dados obrigatórios continua impedindo aprovação. O rascunho de revisão pode ser baixado antes disso.
- A passagem de v4 para v5 e a volta para v4 foram ensaiadas em PostgreSQL isolado. A migração repetida manteve um único cadastro e cada relatório conservou a versão de criação.
- A migração MSC 0035 já aplicada em 15/12 foi reconciliada com a cópia local de mesmo SHA-256. A suíte do banco passou de 39 para 40 testes com a regressão da v14. A configuração ativa não foi modificada. Consulte a [conferência MSC](../018-msc-client-feedback/validation.md).
- Os códigos de qualidade, compilação e dados de teste ficam no projeto. Arquivos dos clientes e PDFs de comparação ficam fora do Git.

## Fidelidade e limites

Dez documentos foram conferidos no Microsoft Word e no Collabora. Os destinos de todos os itens do sumário coincidiram em cada renderização. A quantidade foi de 25 no Draft completo, 18 no Draft sem intermediária, 21 no BQS e 17 no MSC.

- O Draft usa uma única galeria no fim do corpo. A capa e as imagens das planilhas permanecem nos lugares originais. Um documento antigo com alterações manuais só recebe a diagramação nova mediante criação explícita de outra versão.
- O BQS aceita as duas planilhas de oito e dez tanques. O exemplo anotado tem dez páginas e o ensaio completo tem oito, com quatro tabelas nativas editáveis de 13 colunas. A seção 5.2 mantém a redação do modelo. Conferir as menções fixas a VLSFO e Petrobras antes de emitir.
- O MSC de teste manteve 82 campos de dados e as tabelas na cópia sem VBA. Onze avisos permaneceram para revisão. O ensaio completo tem nove páginas e a cópia sem imagens tem quatro.
- Os testes técnicos não substituem o aceite do operador, a confirmação dos valores auxiliares nem a revisão de fotos e anexos. Não foi feita emissão externa. O ciclo interativo com edição manual foi testado localmente. No servidor, a prova usou o worker, a API e a conversão real, sem editar uma vistoria pelo navegador de um operador.

## Retorno controlado

Em caso de necessidade, conferir a versão ativa e identificar as especificações v4 e v5 pelo tipo e versão. Em uma transação, bloquear apenas a linha do tipo BQS, verificar se a v5 segue ativa e restaurar o ponteiro da v4 somente nessa condição. Conferir uma única alteração e registrar o retorno na auditoria. Não excluir versões nem reatribuir relatórios. A versão de aplicação anterior à publicação era `01151c2`. Antes de voltar o código, comprovar que as imagens escolhidas podem atendê-los, inclusive qualquer BQS já criado na v5. Publicar web e worker compatíveis e verificar novamente saúde, filas e uma conversão.

O histórico legado do banco tem registros seletivos. Uma migração específica requer conferência de versão, conteúdo e checksum. Não aplicar em lote o histórico anterior como se a base estivesse vazia.
