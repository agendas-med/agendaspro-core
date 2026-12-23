const { pool } = require("../mysql");
const NodeCache = require('node-cache');
const cache = new NodeCache();
const util = require('util');

const READ_ONLY = /^\s*(SELECT|SHOW|EXPLAIN|SET)\b/i;

let functions = {
    // useCache guarda o resultado em memória; qualquer escrita limpa o cache inteiro.
    executeSql: function (query, queryParams = [], useCache = false, cacheSeconds = 60) {
        const cacheKey = query + JSON.stringify(queryParams);
        if (useCache) {
            const cached = cache.get(cacheKey);
            if (cached !== undefined) return Promise.resolve(cached);
        }
        return new Promise((resolve, reject) => {
            pool.query(query, queryParams, (error, results) => {
                if (error) return reject(error);
                if (!READ_ONLY.test(query)) cache.flushAll();
                if (useCache) cache.set(cacheKey, results, cacheSeconds);
                else cache.del(cacheKey);
                resolve(results);
            });
        });
    },
    // Tudo ou nada. Recebe uma função async (query) => resultado, ou uma lista de { query, queryParams }.
    async executeTransaction(work) {
        const conn = await util.promisify(pool.getConnection).call(pool);
        const query = util.promisify(conn.query).bind(conn);
        try {
            await util.promisify(conn.beginTransaction).call(conn);
            let result;
            if (typeof work === 'function') {
                result = await work(query);
            } else {
                result = [];
                for (const item of work) result.push(await query(item.query, item.queryParams));
            }
            await util.promisify(conn.commit).call(conn);
            cache.flushAll();
            return result;
        } catch (error) {
            await util.promisify(conn.rollback).call(conn)
                .catch(rollbackError => console.error("[mysql] falha no rollback:", rollbackError?.code || 'erro'));
            throw error;
        } finally {
            conn.release();
        }
    },
    createResponse: function (message, returnObj, request_type, request_status) {
        let response = {
            message: message,
            returnObj: returnObj,
            request: {
                type: request_type.toUpperCase(),
                status: request_status
            }
        }

        return response;
    },
    insertCompanyPreference: async function (company_id, preference_code, active) {
        const [current] = await functions.executeSql(
            `SELECT id FROM config_companies_preferences
              WHERE company_id = ? AND preference_id = (SELECT id FROM preferences WHERE code = ?)`,
            [company_id, preference_code]
        );
        if (current) {
            await functions.executeSql(`UPDATE config_companies_preferences SET active = ? WHERE id = ?`, [active, current.id]);
            return;
        }
        await functions.executeSql(
            `INSERT INTO config_companies_preferences (company_id, preference_id, active)
             VALUES (?, (SELECT id FROM preferences WHERE code = ?), ?)`,
            [company_id, preference_code, active]
        );
    },
};

module.exports = functions;
