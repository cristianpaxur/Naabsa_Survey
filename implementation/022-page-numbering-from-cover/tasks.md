# Tarefas — 022

- [x] T-001 — Diagnosticar a numeração atual nos três tipos (PDF via LibreOffice).
- [x] T-002 — Função única no core: Capa/Contents sem número, corpo sem reinício.
- [x] T-003 — Aplicar nos geradores de Draft Survey, MSC e BQS.
- [x] T-004 — Adaptar documentos em edição ao abrir o editor (inclui formato da 021).
- [x] T-005 — Testes unitários, de contrato dos geradores, golden, lint e typecheck.
- [ ] T-006 — Publicar e homologar no Collabora de destino (editor, salvamento e PDF).

## Validação local — 08/12/2026

- Antes: Draft Survey com Capa/Contents sem número e Background = 1; MSC e BQS
  com Contents mostrando 2.
- Primeira versão (Contents mostrando 2) recusada pelo usuário; regra corrigida
  para ocultar também o número do Contents.
- Depois, documentos novos: Draft Survey (6 páginas), MSC (4) e BQS (6) com Capa
  e Contents sem número e a página 3 mostrando 3, iniciada pelo primeiro título;
  sumário aponta o primeiro título na página 3. Mesma quantidade de páginas de
  antes (sem páginas em branco).
- Documentos existentes adaptados: Draft Survey no formato da 021, MSC e BQS
  gerados pela versão anterior produzem o mesmo resultado; segunda passagem
  devolve os mesmos bytes.
- Evidências (PDFs) em `.tmp_docx/numbering-20261208/`.
