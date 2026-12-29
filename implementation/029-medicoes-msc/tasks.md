# Conferência das medições

- [x] T-001 Comparar a planilha, as substituições da revisão e o documento.
- [x] T-002 Reproduzir a divergência e testar a extração e o Word nos modelos MSC.
- [x] T-003 Conferir o documento de trabalho, o PDF e a geração nova no servidor.

## Evidência de 29/12/2026

- A primeira extração deixou oito valores nulos. A revisão recebeu oito zeros com zero casas decimais em endereços do layout anterior. A recuperação posterior da planilha preencheu os valores extraídos, mas manteve a prioridade das oito substituições.
- Entre 23 MSC em edição ou revisão, um tinha esses zeros sobre leituras não nulas. Com confirmação de usar os resultados da planilha, só as oito substituições identificadas foram restauradas. O histórico registra a revisão anterior, os campos restaurados e o PDF verificado com a origem `msc-source-029`.
- Os 44 testes de extração e 84 testes de montagem e fidelidade passaram. O ensaio reproduziu a divergência nos dois formatos de medidor único e verificou que o quadro com leituras independentes e os zeros legítimos continuam válidos.

- No teste de uma importação nova da planilha original com o motor candidato, as dez medições reproduziram os valores e a precisão da origem, sem problemas de extração. Conferidos o Word de trabalho baixado, sua conversão independente e o PDF de prévia do servidor. Os únicos sete parágrafos alterados contêm as dez ocorrências. Os 17 arquivos de mídia e as sete páginas foram mantidos.
- Nos outros quatro documentos de trabalho identificados com um medidor, duas diferenças recalculadas pelo sistema tinham sinal contrário ao da célula de origem. A restauração da linha 3.7 foi verificada no Word e na prévia dessas duas revisões, preservando as anteriores. As duas versões com texto anterior à recuperação foram mantidas.
- Para validar a implantação, conferir o commit da main no web e no worker, a saúde do site e a inicialização das filas.
