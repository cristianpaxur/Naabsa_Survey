# Conferência das medições

- [x] T-001 Comparar a planilha, as substituições da revisão e o documento.
- [x] T-002 Reproduzir a divergência e testar a extração e o Word nos modelos MSC.
- [ ] T-003 Conferir o documento de trabalho, o PDF e a implantação.

## Evidência de 29/12/2026

- A primeira extração deixou oito valores nulos. A revisão recebeu oito zeros com zero casas decimais em endereços do layout anterior. A recuperação posterior da planilha preencheu os valores extraídos, mas manteve a prioridade das oito substituições.
- Entre 23 MSC em edição ou revisão, um tinha esses zeros sobre leituras não nulas. Com confirmação de usar os resultados da planilha, só as oito substituições identificadas foram restauradas. O histórico registra a revisão anterior, os campos restaurados e o PDF verificado com a origem `msc-source-029`.
- Os 44 testes de extração e 84 testes de montagem e fidelidade passaram. O ensaio reproduziu a divergência nos dois formatos de medidor único e verificou que o quadro com leituras independentes e os zeros legítimos continuam válidos.
