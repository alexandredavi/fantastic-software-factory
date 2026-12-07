### Checklist do revisor

- [ ] Abri as telas pelos links de **Ver no preview** (ou do comentário do `fsf-preview`) e naveguei por elas, ou rodei `npm run dev`. Não precisei entrar no produto: as telas com `?estado=` abrem a simulação sem login fora da produção (modo protótipo)
- [ ] Cada critério de aceite (AC) da story dá para ver no protótipo, conforme o mapa na seção Design da spec
- [ ] Os estados vazio, carregando e erro aparecem com `?estado=…`
- [ ] Só são usados componentes e tokens do DS (o lint garante os tokens; confira se não surgiu componente novo sem motivo)
- [ ] Os dados são mock (`src/lib/mocks/`): nenhuma chamada real a API ou banco. Com `?estado=`, a página não lê a sessão nem chama server action (as ações da simulação são em memória)
- [ ] As telas não parecem genéricas: cada uma tem uma ação principal clara, usa a assinatura do DS onde faz sentido e não cai nos clichês G1–G17 (veja Autocrítica visual na seção Design da spec)
- [ ] Os mocks têm cara de dado real: nomes, valores e datas variados

**Ao mergear:** a story recebe a label `design:approved` (workflow `fsf-gates`) e o próximo passo é `/fsf:spec`. Com o Mr. Whiz instalado, ele roda a spec e o parecer no GitHub Actions; o merge do PR da spec continua sendo seu.
