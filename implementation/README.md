# Implementações — Sistema de Relatórios Automatizados Naabsa

> Índice oficial das implementações (Spec-Driven Development). Decomposição derivada do
> [PRD.md](../PRD.md) §12 (milestones M0–M4, tarefas T-01..T-28) conforme a tabela oficial
> do [CLAUDE.md](../CLAUDE.md). Atualize o **Status** aqui sempre que uma implementação mudar de estado.

---

## Índice

| # | Implementação | Tarefas PRD | Status | Progresso |
|---|---|---|---|---|
| [001](./001%20-%20Fundação%20do%20Monorepo%20e%20Infraestrutura/spec.md) | Fundação do Monorepo e Infraestrutura | T-01, T-03 | 🟢 Concluída | 10/10 |
| [002](./002%20-%20Banco%20de%20Dados,%20RLS%20e%20Seed/spec.md) | Banco de Dados, RLS e Seed | T-02 | 🟢 Concluída | 9/9 |
| [003](./003%20-%20Motor%20de%20Extração%20e%20Validação/spec.md) | Motor de Extração e Validação | T-04..T-07 | 🟢 Concluída | 16/16 |
| [004](./004%20-%20Document-Builder%20e%20Geração%20de%20PDF/spec.md) | Document-Builder e Geração de PDF | T-08..T-10 | 🟢 Concluída | 14/14 |
| [005](./005%20-%20Autenticação,%20Dashboard%20e%20Criação%20de%20Relatórios/spec.md) | Autenticação, Dashboard e Criação de Relatórios | T-11..T-13 | 🟢 Concluída | 12/12 |
| [006](./006%20-%20Revisão%20de%20Dados/spec.md) | Revisão de Dados | T-14 | 🟢 Concluída | 10/10 |
| [007](./007%20-%20Pipeline%20de%20Fotos/spec.md) | Pipeline de Fotos | T-15, T-16 | 🟢 Concluída | 11/11 |
| [008](./008%20-%20Editor%20TipTap%20e%20Aprovação/spec.md) | Editor TipTap e Aprovação | T-17, T-18 | 🟢 Concluída | 12/12 |
| [009](./009%20-%20Demais%20Relatórios%20e%20Admin%20de%20Specs/spec.md) | Demais Relatórios e Admin de Specs | T-19..T-23 | 🟡 Planejada | 0/12 |
| [010](./010%20-%20Retençã o,%20IA%20e%20Hardening/spec.md) | Retenção, IA e Hardening | T-24..T-28 | 🟢 Concluída (exceto deploy) | 12/13 |
| [011](./011%20-%20Infraestrutura%20Collabora%20Online%20e%20WOPI%20Host/spec.md) | Infraestrutura Collabora Online e WOPI Host | pós-PRD | 🟢 Concluída | 9/9 |
| [012](./012%20-%20Editor%20Nativo%20Collabora%20e%20Fluxo%20de%20Aprovação/spec.md) | Editor Nativo Collabora e Fluxo de Aprovação | subst. T-17/T-18 | 🟠 Em andamento | 9/10 (T-010: código pronto; rodar E2E c/ stack local) |
| [013](./013%20-%20Gestão%20de%20Identidade%20e%20Acesso/spec.md) | Gestão de Identidade e Acesso (SSO Entra ID) | pós-PRD | 🟡 Planejada | 0/12 |
| [014](./014%20-%20Recuperação%20de%20Erros%20e%20Resiliência%20Operacional/spec.md) | Recuperação de Erros e Resiliência Operacional | pós-PRD | 🟠 Código completo | 10/10 (aceite CA-001..004 pendente na stack local) |
| [015](./015-correcao-integrada/spec.md) | Correções integradas de IA, fotos, texto, acesso e editor | auditoria C01–C15 | 🟠 Código e validação local concluídos | HEIC na imagem e aceite com serviços pendentes |
| [016](./016-msc-functional/spec.md) | MSC funcional de ponta a ponta | correção do modelo MSC aprovado | 🟠 Código e validação local concluídos | 8/8 (ativação em nuvem pendente) |
| [017](./017-msc-feedback-video/spec.md) | Correções MSC a partir do vídeo de 02/10/2026 e do Word de exemplo | feedback do usuário | 🟡 ECR e Word publicados e validados | 13/14 (9/9 páginas idênticas no ensaio Word; geração real de seis páginas conferida no Collabora; ativação DAMLA pendente) |
| [018](./018-msc-client-feedback/spec.md) | Correções MSC de quantidades, fotos e Word | feedback do cliente | 🟢 MSC v14 em produção | [Mapeamentos de Sludge e testes da migração 0035](./018-msc-client-feedback/validation.md) |
| [019](./019-bqs/spec.md) | BQS, planilha e modelo Word | Word anotado do cliente, 09/12/2026 | 🟢 BQS v5 em produção | [T-025 concluída](./025-homologacao-word/validation.md). A v5 substitui a v4 para novos relatórios. As revisões anteriores foram preservadas. |
| [020](./020-dynamic-toc/spec.md) | Índice com páginas atualizáveis | correção do feedback do cliente | 🟠 Código validado localmente | 4/5; homologação online pendente |
| [021](./021-editor-page-numbering/spec.md) | Salvamento do Collabora e numeração após Contents | feedback do cliente | 🟠 Código e PDF validados localmente | 5/6; publicação e homologação online pendentes |
| [022](./022-page-numbering-from-cover/spec.md) | Numeração contada desde a capa, exibida só após o sumário (Draft, MSC, BQS) | feedback do cliente | 🟠 Código e PDF validados localmente | 6/7; quebra de seção na última entrada do sumário (T-007); publicação e homologação online pendentes |
| [023](./023-client-model-fidelity/spec.md) | Fidelidade ao Word anotado do cliente (Draft Survey e MSC) | diagnóstico do BQS MV LOCARNO, fases 2 e 4; trava antes do editor | 🟠 Código e PDF validados localmente | 12/14. Revisão e trava do Word conferem o modelo do cliente; build do web sem `tests/` (T-014); confirmar desvios e decisões com o cliente e homologar |
| [024](./024-relatorios-deterministicos/spec.md) | Regras determinísticas, IA só para fotos e recuperação de Word e PDF | incidentes de Draft Survey e XLSM de teste | 🟢 Publicada | [Verificação dos casos originais](./025-homologacao-word/validation.md). Resta a conferência das vistorias com o operador antes da emissão. |
| [025](./025-homologacao-word/spec.md) | Homologação dos três Word e fotos do Draft no fim | modelos Word do cliente | 🟢 Homologação técnica e ativação concluídas | [Testes e publicação](./025-homologacao-word/validation.md) · BQS v5, Draft v7 e MSC v14 |
| [026](./026-recuperacao-word/spec.md) | Recuperação de documentos em aberto | paginação e leitura das planilhas | 🟢 35 relatórios em edição para conferência | [Validação em produção](./026-recuperacao-word/validation.md) |
| [027](./027-leitura-originais/spec.md) | Conferência de pendências nos arquivos de origem | MSC e Draft Survey | Concluída | [Tarefas](./027-leitura-originais/tasks.md) |
| [028](./028-paginacao-apos-salvar/spec.md) | Paginação depois de salvar no editor | MSC, Draft Survey e BQS | Concluída | [Tarefas](./028-paginacao-apos-salvar/tasks.md) |
| [029](./029-medicoes-msc/spec.md) | Medições da planilha e recuperação da revisão | MSC | Em verificação | [Tarefas](./029-medicoes-msc/tasks.md) |

---

## Ordem de execução e dependências

Executar **na ordem numérica**, respeitando o grafo abaixo. Não iniciar uma implementação
com pré-requisitos pendentes (regra do PRD §12: não iniciar milestone seguinte com tarefas
pendentes no atual).

```
001 ──▶ 002 ──▶ 005 ──▶ 006 ──┐
  │       │       │           ├──▶ 008 ──▶ 009 ──▶ 010
  ├──▶ 003 ──────┤            │
  │       │      └──▶ 007 ────┘
  └───────┴──▶ 004 ───────────┘
```

| Implementação | Depende de |
|---|---|
| 001 | — |
| 002 | 001 |
| 003 | 001 |
| 004 | 001, 002, 003 |
| 005 | 002, 003 |
| 006 | 003, 005 |
| 007 | 002, 005 |
| 008 | 004, 006, 007 |
| 009 | 004, 008 |
| 010 | 008 |
| 011 | 002, 004 |
| 012 | 011, 004, 008 |
| 013 | 002, 005 |
| 014 | 010, 012 |
| 015 | Auditoria do código atual; correção de 005–014 |

Paralelização possível: após 001, **002 e 003** podem andar em paralelo; após 005,
**006 e 007** podem andar em paralelo.

---

## Insumos do cliente que bloqueiam tarefas (PRD §15)

| Insumo | Fornecedor | Bloqueia | Status |
|---|---|---|---|
| Tipo de relatório prioritário | Cliente | 003 (spec real do 1º tipo — PRD T-07) | ✅ Recebido 2026-06-23 — **`draft_survey`** |
| Modelo Word + exemplo preenchido (1º tipo) | Cliente | 004 (conteúdo real — PRD T-08) | ✅ Recebido 2026-06-23 (`MV-PERSEUS-I.model.docx`) |
| Planilha pré-moldada real (1º tipo) | Cliente | 003/T-011..T-016 (PRD T-07) | ✅ Recebido 2026-06-23 (`draft_survey.real.v1.xlsx`) |
| Modelos Word + planilhas dos **demais** tipos | Cliente | 009 (PRD T-19..T-22) | 🟠 BQS recebido em 23/10/2026: XLSX + PDF substituindo Word; ver 019. Outros tipos pendentes |
| Chave PIX/recebimento e acesso ao VPS | Interno | 001 (deploy no VPS — dev local livre; PRD T-03) e 010 (PRD T-28) | 🔴 Pendente |
| **App Registration no tenant Microsoft Entra ID** | Cliente (TI) | 013 (SSO — T-001; dev contra tenant de teste) | 🔴 Pendente |

> **1º tipo (`draft_survey`) destravado em 2026-06-23.** Insumos versionados em
> `tests/fixtures/{planilhas,specs,reports}/draft_survey/`. O spec real (`draft_survey.v1.json`)
> exigiu o **contrato v2 multi-aba** (lê 6 abas) — ver 003 §3.4.1 e tarefas 003/T-013..T-016 e
> 004/T-011..T-014. Conteúdo do PDF em **inglês**; UI em pt-BR.
>
> **Pivot 2026-06-24 — geração de PDF via `.docx` nativo.** Para fidelidade ao modelo Word, a
> 004 foi reescrita: o worker monta um `.docx` nativo (lib `docx`) e converte por LibreOffice,
> com sumário clicável e variantes. Preview e abertura de `approved`/`generated` mostram o PDF
> real (novo job `preview_pdf`); o caminho HTML (`/print`, `PrintDocument`) foi removido. O
> TipTap segue como editor (não é mais a fonte do PDF). Ver o callout no [spec 004](./004%20-%20Document-Builder%20e%20Geração%20de%20PDF/spec.md).
>
> **Pivot 2026-06-26 — editor nativo via Collabora Online (011 + 012).** O TipTap diverge
> visualmente do PDF (dois renderizadores) e o `document_json` nem alimenta a geração. Para
> **fidelidade exata**, o editor passa a ser o **Collabora Online (CODE)** — LibreOffice no browser,
> o **mesmo motor** do PDF — editando um `working.docx` por relatório (via WOPI). Modelo **híbrido**:
> o pipeline gera o rascunho `.docx` (buildDocx), o operador edita nativamente, e na aprovação o
> `working.docx` **editado** é convertido em PDF (LibreOffice) — sem reconstruir dos dados.
> **011** entrega a infra (container + WOPI host); **012** substitui o editor e religa o fluxo.
> Trade-off aceito: perde a trava de layout do TipTap; o `.docx` vira a fonte da verdade após a montagem.

---

## Referências de design

- Protótipo interativo (primário): `design/naabsa-survey/project/Naabsa Protótipo.dc.html`
- Board estático hi-fi (design system + 9 telas): `design/naabsa-survey/project/Naabsa Relatórios.dc.html`
- Mapeamento tela → implementação: ver [CLAUDE.md](../CLAUDE.md)
