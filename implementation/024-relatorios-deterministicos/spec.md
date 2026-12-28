# 024 · Relatórios determinísticos e recuperação de documentos

## Objetivo

Permitir que o operador confira o que veio da planilha, corrija os dados e obtenha um Word editável, mesmo se a geração oficial, a fila ou o editor estiverem indisponíveis. O PDF definitivo exige aprovação humana de uma versão específica.

## Incidentes atendidos

- Em Draft Survey, o gerador tratava fundeio como bordo de atracação e exigia uma segunda leitura que a planilha não descreve.
- Na mesma modalidade, as linhas de comprador e terminal sem peso provocavam dois bloqueios no modelo. A conferência precisava distinguir ausência legítima de quebra de texto.
- A planilha de teste MSC contém fórmulas salvas, macros, medições opcionais em branco e valores zero. A interpretação de números, de horário e de lacunas precisa ser estável.
- A montagem do documento era um ponto único de falha. Sem o editor ou o processamento completo, o operador ficava sem uma cópia Word.
- A revisão de dados e a checagem de páginas dependiam de respostas de IA.
- O Microsoft Word separava títulos ou números de página no sumário MSC. Dois itens não tinham campos de página dinâmicos.
- O DOCX de Draft Survey incluía três arquivos internos do exemplo mesmo quando a foto e as planilhas visíveis já eram as da vistoria. O PNG de preenchimento de espaços vazios tinha dados inválidos e podia gerar uma mancha na capa durante a conversão.

## Regras de aceite

1. **Origem dos dados.** Aceitar XLSX e XLSM compatíveis. Usar os resultados de fórmula salvos. Verificar que a cópia de trabalho sem macros mantém os valores e tabelas utilizados pelo modelo. Nunca executar VBA. Rejeitar arquivo ilegível, incompatível ou com operação não reconhecida antes de publicar a troca. A substituição válida conserva as fotos e inicia a revisão dos novos valores. Alteração concorrente, erro de armazenamento ou rejeição da planilha preserva a revisão anterior.
2. **Motor.** Aplicar regras locais e reproduzíveis para extração, normalização, avisos, texto e paginação. Recuperar somente valores legados comprovados pela planilha. Respeitar modificações do operador, inclusive zero e limpeza explícita. Expor o campo e a origem quando um dado exige correção. Desconsiderar pareceres antigos de IA no cálculo de pendências.
3. **Draft Survey.** Reconhecer `Inner Anchorage` em C31 ou no local C6 sem bordo informado. Nessa condição não exigir cais, bordo oposto ou barco. Normalizar variantes de `Port Side` e `Starboard Side`. Em cada fase, imprimir o valor de cada parte somente quando informado, inclusive zero. Manter os demais pesos e o texto obrigatório. Distinguir ausência acidental de declaração explícita de peso não informado. Preservar a verificação contra o modelo do cliente.
4. **MSC e BQS.** Mostrar medições opcionais ausentes como não informadas e emitir avisos localizáveis. Respeitar horas, separadores, precisão, fórmulas com zero e eventos efetivos do Time Log. No BQS v3, distinguir as planilhas de oito e dez tanques e recuperar campos deslocados antes de aplicar as correções manuais. A planilha expandida usa as quatro marcações da v4 para declarações e diferenças de cada fase. A v3 original continua disponível para oito tanques, sem trocar o cadastro de versão do relatório. Manter os modelos ativos, o texto e a ordem das seções. Medir a paginação e identificar páginas vazias por regras locais.
5. **Fotos.** IA opcional e restrita à classificação de JPEG processado do próprio relatório. Decodificar a imagem e enviar apenas o JPEG regravado e o contexto dos espaços de foto. Uma falha do provedor permite a seleção manual. Respeitar correções, exclusões e recortes. Impedir que imagem ausente ou atribuição não confirmada desapareça silenciosamente do documento.
6. **Word.** Compartilhar modelos e montagem entre web e worker. Em Revisão, Fotos e recuperação de falha, oferecer Word marcado como rascunho com dados persistidos e pendências, sem alegar que inclui fotos ou edições do editor. Se o modelo falhar, oferecer uma ficha editável com os campos. Para o documento salvo, anterior ou aprovado, entregar os bytes da versão solicitada respeitando sessão, autorização e caminho do relatório. Nunca destruir o original ao recriar o Word.
7. **PDF.** Confirmar o salvamento pela revisão WOPI. Se o editor estiver indisponível, exigir a prévia da versão salva e nova ação explícita de aprovação. Respeitar o bloqueio de edição e detectar mudanças concorrentes. Vincular a prévia à revisão e ao conteúdo do Word. Tentar a conversão local se o Collabora falhar. Permitir baixar a prévia, retentar filas, recuperar prévia truncada e gerar o PDF da versão aprovada. Distinguir falha de enfileiramento de documento em processamento.
8. **Entrega.** Validar os três tipos com a aplicação compilada, navegador, fila isolada e conversor local. Publicar web e worker juntos após homologação. Não é necessária alteração de schema ou ativação automática de versão de modelo.
9. **Conferência no Word.** Manter título e página de cada item do sumário MSC na mesma linha, com destino dinâmico, inclusive na troca de fotos. Gerar o Draft Survey sem a foto e as duas imagens de planilha do exemplo dentro do pacote DOCX. Preservar a marca, os dados e as imagens do caso. Reservar um espaço transparente para fotos não atribuídas. Distinguir espaços vazios de arquivos corrompidos e identificar a imagem que exige correção. Conservar os arquivos de referência intactos.

## Limites

Uma cópia de revisão pode conter pendências e não deve ser apresentada ao cliente como aprovada. A emissão depende de dados disponíveis, autorização, armazenamento e serviços de conversão. A aplicação não inventa medições ou provas fotográficas e não aprova documentos em nome do operador.

[Execução](./tasks.md) · [Validação e homologação](./validation.md)
