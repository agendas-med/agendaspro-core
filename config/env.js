// Carrega o .env local uma única vez. Em testes (NODE_ENV=test) o .env real nunca é lido:
// os testes definem apenas as variáveis de que precisam.
// ENV_FILE troca o arquivo inteiro (ex.: ENV_FILE=.env.demo no ambiente de demonstração isolado):
// o .env normal NÃO é lido junto, para não misturar chaves reais com a demonstração.
const path = require('node:path');

if (process.env.NODE_ENV !== 'test') {
  const file = process.env.ENV_FILE;
  const result = require('dotenv').config(file ? { path: path.resolve(__dirname, '..', file) } : undefined);
  if (file && result.error) throw new Error(`ENV_FILE aponta para um arquivo que não pôde ser lido: ${file}`);
}
module.exports = process.env;
