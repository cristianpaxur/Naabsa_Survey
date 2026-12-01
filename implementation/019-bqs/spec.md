# 019 — BQS por planilha e modelo Word

Data: 23/10/2026. Escopo autorizado: mapear campos, reconstruir Word editável,
gerar relatório da planilha fornecida e preparar integração reutilizável no Naabsa.

No início, o PDF fornecido foi a referência de estrutura, pois o Word ainda
não estava disponível. Em 26/10/2026, o usuário forneceu os originais Word/XLSX;
o contrato v2 substituiu a reconstrução inicial e preservou a v1 no histórico.
Os dados da vistoria vêm exclusivamente da planilha fornecida e dos overrides
confirmados. A publicação foi autorizada após homologação no destino. Não pressupõe equivalência
com o slug legado `bunker_surveyor`.

Critérios:

1. Origens, destinos, unidades, precisão e ausências registrados por campo.
2. Quatro tabelas com números zero, cache de fórmulas e agregações preservados.
3. Word com tabelas nativas, campos manuais e fotos substituíveis.
4. PDF paginado, sumário verificável e dados sem exemplos de outro navio.
5. Atualização de fotos preserva edições; PDF final usa snapshot salvo.
6. Testes de extração, cálculos, fotos, integração e regressão dos tipos existentes.
7. Homologação no destino separada da validação local.

Contrato detalhado: [bqs.artifact.md](../../templates/bqs.artifact.md).
Mapa com dados reais mantido nas evidências privadas locais.

Extensão autorizada em 16/11/2026: aplicar ao BQS o padrão visual dos relatórios
MSC/Draft (fontes, capa/contatos, cabeçalhos, rodapé e margens), mantendo o
conteúdo e o mapeamento BQS. Homologar a geração, os salvamentos nativos e o
PDF no Collabora antes de publicar para novas montagens. Documentos já salvos
mantêm seu histórico e suas edições.


Em 01/12/2026, o usuário encaminhou o XLSX revisado e o Word anotado. A v3
atualiza as origens de capa, carga, datas, temperaturas e quantidades, lê o
fim do abastecimento em seu próprio evento e aplica a regra de leitura ausente
do medidor. O modelo mantém o padrão Naabsa de novembro. O contrato registra
os hashes e as decisões de mapeamento. [Contrato BQS](../../templates/bqs.artifact.md)

Na segunda revisão de 01/12/2026, a planilha da barcaça ganhou dez linhas de
tanques por etapa e passou a informar separadamente os totais e as diferenças
do inspetor na abertura e no fechamento. A v4 lê as duas variantes da planilha
e usa o Word enviado como referência de layout. [Contrato da v4](../../templates/bqs.artifact.md#bqs-v4-da-segunda-revisão-de-01122026)
