# API do Silagem MS: relatório de pagamento da colheita

API somente leitura com o relatório de pagamento dos caminhões da colheita de silagem. As contas são as
mesmas do Excel que o app gera:
- peso líquido por caminhão, separado por motorista e por talhão;
- frete por tonelada conforme o trecho do talhão até as trincheiras;
- valor, diesel do mês e saldo.

Dados bancários (CNPJ, banco, agência, conta, nota) **não** são expostos.

## Acesso

- **Endereço base:** `https://<serviço>.up.railway.app`. O endereço final é informado ao integrar.
- **Autenticação:** chave de API em todo pedido, em um destes cabeçalhos:
  - `Authorization: Bearer <chave>`
  - `X-API-Key: <chave>`
- **Chave:** cada sistema recebe a sua. Guarde-a como segredo (variável de ambiente), nunca no código.

Sem chave, ou com chave inválida, a resposta é `401`.

## Rotas

### `GET /saude`
Não exige chave. Responde `200 {"ok": true}`. Serve para health check.

### `GET /v1/relatorio-pagamento`

Período, de uma destas formas:

| Parâmetro | Exemplo | Significado |
|---|---|---|
| `mes` | `2026-11` | O mês inteiro (de 01/11 a 30/11). |
| `de` e `ate` | `de=2026-11-17&ate=2026-12-03` | Intervalo de datas, inclusive nas duas pontas. |

Exemplo:

```
curl -H "Authorization: Bearer $CHAVE" "https://<serviço>.up.railway.app/v1/relatorio-pagamento?mes=2026-11"
```

#### Erros

O corpo do erro é sempre `{"erro": "mensagem"}`.

| Status | Quando |
|---|---|
| `400` | Período inválido. |
| `401` | Chave ausente ou inválida. |
| `404` | Rota inexistente. |
| `405` | Método diferente de GET. |
| `500` | Erro interno. |

## Resposta (`200`, JSON)

Formatos dos valores:
- toneladas com 3 casas decimais;
- valores em reais com 2 casas;
- datas como `AAAA-MM-DD`;
- data e hora como `AAAA-MM-DDTHH:mm`, no horário local da fazenda (America/Campo_Grande).

```json
{
  "versao": "1",
  "geradoEm": "2026-12-03T15:00:00.000Z",
  "periodo": { "de": "2026-11-01", "ate": "2026-11-30" },
  "taxasFrete": { "ate10kmPorT": 13, "acima10kmPorT": 17 },
  "totais": { "cargas": 392, "toneladas": 3412.5, "valor": 52345.67, "diesel": 7715.23, "saldo": 44630.44 },
  "caminhoes": [
    {
      "numero": 5,
      "placa": "CXJ7E24",
      "motoristaTitular": "Sebastião David",
      "motoristas": ["Sebastião David"],
      "cargas": 46,
      "toneladas": 368.912,
      "valor": 5521.3,
      "diesel": 450.51,
      "saldo": 5070.79,
      "porTalhao": [
        {
          "motorista": "Sebastião David",
          "talhaoId": "abc123",
          "talhao": "TL 2A - CAU",
          "colheita": { "finalizada": true, "data": "2026-11-27", "texto": "Finalizada em 27/11/2026" },
          "trecho": { "acima10km": true, "origem": "fazenda", "linhaRetaKm": 5.5 },
          "valorPorT": 17,
          "cargas": 35,
          "toneladas": 274.6,
          "valor": 4668.2
        }
      ]
    }
  ],
  "talhoes": [
    {
      "talhaoId": "abc123",
      "talhao": "TL 2A - CAU",
      "colheita": { "finalizada": true, "data": "2026-11-27", "texto": "Finalizada em 27/11/2026" },
      "trecho": { "acima10km": true, "origem": "fazenda", "linhaRetaKm": 5.5 },
      "valorPorT": 17,
      "cargas": 263,
      "toneladas": 2051.3,
      "valor": 34872.1
    }
  ],
  "cargas": [
    {
      "romaneio": "12902",
      "saidaEm": "2026-11-30T11:24",
      "talhao": "TL 18A - PD",
      "numero": 5,
      "placa": "CXJ7E24",
      "motorista": "Sebastião David",
      "liquidoKg": 8400,
      "pesoSuspeito": false
    }
  ],
  "avisos": []
}
```

Os números acima são só exemplo.

### Campos

#### `caminhoes[]`
Um item por caminhão que teve carga no período, em ordem pelo nº de cadastro.

| Campo | Significado |
|---|---|
| `toneladas`, `valor` | Soma de `porTalhao`. |
| `diesel` | Diesel lançado para o caminhão nos meses que o período toca. `null` se não houver lançamento. |
| `saldo` | `valor − diesel`. |
| `motoristas` | Mais de um nome quando o caminhão teve substituto no período. |

#### `caminhoes[].porTalhao[]`
Uma linha por motorista × talhão.

| Campo | Significado |
|---|---|
| `valor` | `toneladas × valorPorT`. |

#### `colheita`
Situação da colheita do talhão.

| Campo | Significado |
|---|---|
| `finalizada` | `true` se a colheita do talhão foi finalizada. |
| `data` | Com `finalizada: true`, a data de finalização. Com `false`, a data da última carga do talhão (de todo o histórico, não só do período). |

#### `trecho`
Faixa do frete do talhão.

| Campo | Significado |
|---|---|
| `acima10km` | `true` = mais de 10 km até as trincheiras (`acima10kmPorT`); `false` = até 10 km (`ate10kmPorT`). |
| `linhaRetaKm` | Distância em linha reta do centro do talhão até as trincheiras. |

Valores de `origem` (de onde saiu a faixa):

| `origem` | Significado |
|---|---|
| `escolhida` | Faixa escolhida no app. |
| `distância informada` | Distância informada pela estrada. |
| `fazenda` | Fazenda Cauã: mais de 10 km pela estrada. |
| `linha reta` | Calculada pela linha reta até as trincheiras. |
| `sem contorno` | Talhão sem contorno no mapa; usa a faixa de mais de 10 km. Conferir. |

#### `cargas[]`
Todas as cargas pesadas do período, em ordem de saída.

| Campo | Significado |
|---|---|
| `pesoSuspeito: true` | Peso impossível para um caminhão (acima de 30 t líquidas ou 60 t brutas): provável erro de lançamento na balança. Conferir antes de pagar. |

#### `avisos[]`
Textos para mostrar a quem vai pagar: cargas com peso suspeito e talhões sem contorno.

### Observações

- **Atualização:** os dados vêm do Firestore do app e podem levar até 60 s para aparecer, por causa do cache do servidor.
- **Fechamento do mês:** o mês só fecha depois que o relatório da balança do último dia é importado no app. Até lá, consultas ao mesmo mês podem mudar.
- **Mudanças no formato:** campos novos podem ser acrescentados sem aviso; ignore os que não conhecer. Mudança que quebre o formato vira `/v2/...`.

## Implantação (Railway)

O serviço está na pasta `api/` deste repositório. Configuração em `railway.json`:
- build: `npm run api:verificar`;
- start: `npm run api`;
- health check: `/saude`.

Variáveis de ambiente do serviço:

| Variável | Valor |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | JSON da conta de serviço do Firebase (projeto `silagem-ms`), em uma linha. Gere em Console do Firebase → Configurações do projeto → Contas de serviço → Gerar nova chave privada. |
| `API_KEYS` | Chaves aceitas, separadas por vírgula; cada uma com 24 caracteres ou mais. Use uma por sistema que consome a API. Para trocar uma chave, inclua a nova, avise o sistema e depois tire a antiga. |
| `FAZENDA_ID` | Opcional. O padrão é `vertente`. |
