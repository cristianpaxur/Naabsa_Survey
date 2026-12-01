# Correções do feedback MSC de 14/10/2026

Pedido: analisar e resolver os dois vídeos enviados pelo cliente, sem o fluxo Superpowers.

## Evidência

O relatório MSC CAROLINA `77e63404-10f4-4c70-bd1e-f0a4e52bcd78` usa o spec MSC v4, com 43 campos e apenas Vessel, Engine room, Survey attendance e ECR. A planilha original contém os valores de quantidades com resultados de fórmulas armazenados; os 38 mapeamentos adicionais presentes na fixture atual não fazem parte desse spec. A montagem resolve somente campos declarados no spec, produzindo os traços em vez dos números.

O Word existente foi baixado antes de qualquer intervenção. Seus 215 parágrafos de texto, desconsiderado o sumário, correspondem aos da remontagem com o código e os dados publicados; não foram encontrados acréscimos de texto manual. O objeto atual está na revisão 7. A organização das fotos no banco difere da montagem antiga do Word, preservada ao voltar para fotos.

## Critérios

- Robert Masse aparece como contato padrão; um contato explícito mantém precedência.
- Capa e Vessel são escolhas separadas. Após a revisão do cliente em 16/10, fotos de casco ficam em Vessel, com compatibilidade para alocações Hull anteriores.
- Uma foto alocada sai da galeria e reaparece ao ser desalocada; ordenação e recorte continuam disponíveis no grupo.
- Muitas fotos não alargam a tela nem escondem títulos e controles.
- Novos campos de quantidades são acrescentados sem substituir mapeamentos personalizados, valores existentes ou overrides. Campos ausentes de extrações antigas são lidos da planilha original durante a montagem.
- O Time log imprime as bordas da tabela original, conforme a revisão de 19/10: linhas entre eventos, separação de data/horários e cabeçalho Time mesclado.
- Voltar das fotos atualiza as seções fotográficas e o sumário do Word, preserva textos e a versão anterior e recusa publicação concorrente.
- A atualização das fotos preserva o estilo e a altura já ajustada da capa. Se os contatos transbordarem, reduz somente a foto proporcionalmente e mede novamente o sumário. Não publica um Word atualizado com os contatos do comando fora da primeira página.
- Quantidade descartada vem do balanço dos tanques (`Sludge`, TOTAL, coluna K), distinto da soma dos caminhões. A retenção do comandante vem de `Sludge retained aft actual disposal`, coluna D. Ambos seguem os rótulos quando linhas são deslocadas e respeitam valores e precisão revisados pelo operador.
- A diferença do surveyor é flowmeter menos soundings; o percentual é essa diferença dividida pelo flowmeter × 100, calculados antes do arredondamento. Valores explícitos, inclusive zero e limpeza, prevalecem. Falta de dados ou denominador zero deixa o resultado correspondente indisponível.
- `Summary!B16` aceita data ou Yes/No de último atendimento, sem inventar valores numéricos históricos.
- O título, os rótulos e os valores de Surveyors figures na seção 3.7 ficam alinhados em posições fixas, mantendo o conteúdo e a precisão dos números.
- Bandeira, porto, capitão e chefe de máquinas usam capitalização normal no documento, preservando os valores originais da extração. O nome institucional é sempre Mr. Wagner de Abreu, independente de Summary!B15; o campo Surveyors deixa de ser oferecido na revisão.
- Texto numérico inequivocamente inglês, como `Summary!B35 = "24,158.9"`, mantém a escala de 24.158,90 t. Números pt-BR e precisão de exibição continuam suportados. Montagens antigas só recuperam o Light ship da mesma célula quando o valor salvo coincide exatamente com a interpretação defeituosa anterior e não existe override explícito.
- Hull não gera seção nem entrada no sumário. Suas fotos legadas são acrescentadas depois das fotos de Vessel. A migração 0028 consolida as alocações de relatórios abertos, preserva recortes, arquivos, estado de IA e versões Word/PDF, audita as posições anteriores e mantém relatórios finalizados/excluídos intactos.
- Publicação e ativação somente depois de aplicar a alteração aditiva de schema; conferir o CAROLINA real no Collabora.

## Alcance operacional

As migrations 0023 e 0024 copiam specs incompletos e atualizam vínculos de relatórios abertos. Relatórios aprovados, gerados e excluídos mantêm os vínculos. Nenhuma dessas migrations reconstrói documentos nem altera alocações. Os triggers já existentes invalidam revisões de IA após a troca de spec, como na ativação ECR anterior.

A 0025 acrescenta uma revisão de alterações das fotos, usada na publicação otimista. Deve ser aplicada antes de publicar web/worker, que passam a consultar essa coluna. Não executar o runner completo no banco legado sem histórico reconciliado; aplicar somente o lote preparado com cópia, transação e conferência dos campos protegidos.

A correção do Word já existente exige uma nova versão: a atualização de fotos preserva os demais textos, inclusive os campos antigos em branco. Para a intervenção pontual no CAROLINA, reconferir a revisão/caminho, preservar o original, confirmar ausência de sessão WOPI ativa e comparar os dados antes da publicação. Não apagar o Word anterior nem mover fotos por inferência.

## Regressões encontradas no ensaio real de 15/10

O novo relatório de teste `5db77f1c-c00b-44df-8268-22ec328fd5c3` extraiu os 81 campos do modelo v8. A linha adicional da planilha CAROLINA desloca o bloco de Sludge: endereços fixos passam a ler valores de outra grandeza. As fontes de registros do comandante e do surveyor devem usar rótulos em intervalos separados. A frequência do purificador tem duas grafias conhecidas, com e sem ponto em `freq.`; ambas são explícitas no spec. Rótulos duplicados continuam sendo recusados.

A migration 0026 cria uma nova spec ativa somente para novos relatórios. Preserva campos com células/abas/âncoras personalizadas e não modifica nenhum relatório existente nem seus valores, documentos ou alocações. Publicar web/worker com suporte a `row_anchor.aliases` antes de aplicar a migration. Não executar o runner completo no banco legado.

O Collabora reescreve os IDs de estilos e numeração ao salvar um Word. Importar os parágrafos fotográficos do modelo sem adaptar suas propriedades deixa a seção sem a numeração esperada e impede a medição do sumário. A sincronização deve usar as propriedades de parágrafo do documento de destino, mantendo sua lista de seções e seus estilos, inclusive para entradas do sumário e Hull acrescentado depois.

## Revisão do cliente de 01/12/2026

| Item do MSC | Campo no Word | Origem na planilha revisada |
|---|---|---|
| 3.5 Sludge Disposal | Quantity disposed (m³) | `Sludge!K39` |
| 3.5 Sludge Disposal | Quantity retained, Ch. Eng. figures (m³) | `Sludge!D37` |
| 3.5 Sludge Disposal | Quantity retained, Surveyor figures (m³) | `Sludge!I27` |
| 3.5 Sludge Disposal | Pumping rate (m³/h) | `Sludge!E55` |
| 3.6 Sludge Rate Production | Sludge rate production, Surveyor figures (%) | `Sludge!D45` |
| 3.7 Consumption X Flowmeters | Ch. Eng. Figures, na ordem Logbook, Flowmeters, Dif. em mt e Dif. em % | `LOG Audit!E41:E44` |
| 3.7 Consumption X Flowmeters | Surveyors figures, na ordem Flowmeters, Dif. em mt e Dif. em % | `Sludge!D42:D44` |

As origens vêm das imagens recebidas. Soundings na seção 3.7 usa o consumo do surveyor da seção 3.6. Uma célula nova vazia aparece como travessão, inclusive `Sludge!D44`. Entradas numéricas com formato percentual do Excel são convertidas em pontos percentuais. A precisão da célula e as correções da revisão seguem as regras de exibição do MSC.

A migração 0031 cria uma versão da configuração para novos relatórios. Os rótulos da comparação anterior em `LOG Audit` identificam as planilhas de referência antigas e selecionam seus mapeamentos. A ativação depende da publicação da versão de web e worker que lê esse contrato.
