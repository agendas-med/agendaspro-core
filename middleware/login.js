const jwt = require("jsonwebtoken");
const { getJwtSecret } = require("../config/jwt");
const functions = require("../utils/functions");

// Access token válido, de uma sessão ainda aberta e emitido depois da última troca de senha.
// Consulta em cache de 60 s; qualquer escrita no banco limpa o cache, então sair vale na hora.
// Tokens emitidos antes de existir `sid` seguem valendo até vencer (no máximo ACCESS_TOKEN_TTL).
module.exports = async (req, res, next) => {
  let decode;
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      return res.status(401).send({ mensagem: "Token não fornecido" });
    }
    decode = jwt.verify(header.slice(7).trim(), getJwtSecret(), { algorithms: ["HS256"] });
    if (!Number.isInteger(Number(decode?.id))) throw new Error("token sem id");
  } catch (error) {
    return res.status(401).send({ mensagem: "Falha na verificação da autenticação" });
  }
  try {
    const rows = await functions.executeSql(
      `SELECT UNIX_TIMESTAMP(u.password_changed_at) AS changed,
              EXISTS (SELECT 1 FROM refresh_tokens r WHERE r.family_id = ? AND r.user_id = u.id AND r.revoked_at IS NULL) AS active
         FROM users u WHERE u.id = ?`,
      [String(decode.sid || ""), Number(decode.id)], true, 60,
    );
    const issuedAt = Number(decode.orig_iat || decode.iat);
    if (!rows.length || (decode.sid && !Number(rows[0].active)) || (rows[0].changed && issuedAt < Number(rows[0].changed))) {
      return res.status(401).send({ mensagem: "Sessão expirada. Entre novamente." });
    }
  } catch (error) {
    return res.status(503).send({ mensagem: "Serviço indisponível. Tente novamente." });
  }
  req.usuario = decode;
  next();
};
