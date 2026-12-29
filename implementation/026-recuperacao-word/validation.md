# 026 · Recuperação de relatórios em aberto em 28/12/2026

## Escopo

Dos 46 registros em edição ou rascunho fora da lixeira, 35 eram vistorias com planilha. Sete rascunhos sem planilha e quatro registros de teste ficaram de fora. A recuperação abrangeu 19 MSC, 12 Draft Survey e quatro BQS. Os BQS existentes permaneceram na v4. A v5 continua ativa para novas vistorias.

## Diagnóstico e tratamento

Em sete arquivos MSC salvos antes da correção, a tabela de contatos ultrapassava a capa, deslocando o sumário para a página 3. O editor reabre o Word salvo para respeitar o trabalho manual. Publicar o gerador corrigido não atualizaria esses documentos. A correção aplicou o ajuste de capa e recalculou o sumário. Em um caso, duas subseções vazias permaneciam no índice depois da edição do corpo.

A leitura determinística passou a reconhecer a disposição compacta das abas LOG Audit e Sludge, preservando os ajustes explícitos do operador, inclusive zeros. A validação aceita a atualização individual do logbook ou do VRS. No Draft, a operação Discharging passou a ser reconhecida como descarga.

| Tratamento do Word | Documentos |
| --- | ---: |
| Remontagem com a planilha e a revisão disponível | 11 |
| Ajustes de paginação, posição da galeria ou sincronização das fotos sobre o Word editado | 15 |
| Preservação do Word existente com renovação da prévia | 9 |

Entre os documentos ajustados, dois receberam também valores numéricos de uma nova leitura da própria planilha em lacunas com correspondência única. O conteúdo preenchido, as imagens e a paginação foram conferidos. Os arquivos substituídos em 21 vistorias foram arquivados. As cinco primeiras montagens não tinham arquivo anterior.

## Evidências técnicas

- A troca verificou a revisão dos dados e das fotos, o caminho, a geração e a revisão do Word e a ausência de trava vigente. As prévias não alteraram o PDF oficial nem os registros de aprovação.
- A releitura dos 35 pares de arquivos no armazenamento conferiu as assinaturas SHA-256, a revisão vigente, o vínculo da prévia com o Word, as imagens e as versões anteriores. O conversor do servidor produziu 274 páginas, sem páginas vazias. Nos 35 casos a capa ocupa a página 1, o sumário a 2 e o corpo começa na 3.
- As 637 fotos ficaram disponíveis, sendo 586 atribuídas e 51 extras. As imagens inseridas diretamente no documento podem fazer a contagem do Word divergir da seleção na aplicação.
- A [candidata](https://github.com/cristianpaxur/Naabsa_Survey/actions/runs/52416159737) e a [main](https://github.com/cristianpaxur/Naabsa_Survey/actions/runs/52423403127) passaram pela verificação de qualidade. O Dokploy concluiu a publicação da revisão [50709e7](https://github.com/cristianpaxur/Naabsa_Survey/commit/50709e7f2e7d60010d6afab53ccbfc7a15209d9d) no site e no worker. A consulta de saúde e o consumo das filas foram verificados.
- No Edge, duas vistorias de Draft anteriormente bloqueadas e um MSC com a capa corrigida abriram no editor. O botão Preview disponibilizou o PDF para conferência, com 7, 7 e 11 páginas, respectivamente. O Word ficou disponível para download. A conferência do painel encontrou as 35 vistorias em edição.

A validação técnica não substitui a revisão de medições, datas, responsáveis e fotos pelo operador. Os apontamentos detalhados por vistoria permanecem fora do repositório. Não houve aprovação nem envio.
