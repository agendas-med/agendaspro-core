const express = require('express');
const router = express.Router();
const login = require("../middleware/login");
const _customersService = require("../services/customersService");
const _companiesService = require("../services/companiesService");
const functions = require("../utils/functions");
const validate = require("../middleware/validate");
const { sendError } = require('../middleware/errorHandler');
const privacyService = require('../services/privacyService');

// Exclusão só via privacyService: sem histórico financeiro (senão 409, use a anonimização) e 404 se não existir.
const customerId = (req) => (/^\d{1,10}$/.test(req.params.customer_id) ? Number(req.params.customer_id) : 0);

router.post("/", login, validate.validateCompanyAccess, validate.validateRequest(validate.schemas.customers.createCustomer), (req, res, next) => {
    _companiesService.checkCompanyPermission(req.usuario.id, req.headers['selected-company']).then(() => {
        _customersService.create(req.headers['selected-company'], req.body.name, req.body.cpf, req.body.birthday, req.body.tel, req.body.image, req.body.email).then(() => {
            let response = functions.createResponse("Cliente cadastrado com sucesso", null, "POST", 200);
            return res.status(200).send(response);
        }).catch((error) => {
            return sendError(req, res, error, 500);
        })
    }).catch((error) => {
        return sendError(req, res, error, 403);
    })
});

router.delete("/:customer_id", login, validate.validateCompanyAccess, (req, res) => {
    _companiesService.checkCompanyPermission(req.usuario.id, req.headers['selected-company']).then(() => {
        const companyId = req.headers['selected-company'];
        privacyService.deleteCustomer(companyId, customerId(req)).then(() => {
            let response = functions.createResponse("Cliente removido com sucesso", null, "DELETE", 200);
            return res.status(200).send(response);
        }).catch((error) => sendError(req, res, error, 500));
    }).catch((error) => sendError(req, res, error, 403));
});

router.patch("/:customer_id", login, validate.validateCompanyAccess, validate.validateRequest(validate.schemas.customers.createCustomer), (req, res) => {
    _companiesService.checkCompanyPermission(req.usuario.id, req.headers['selected-company']).then(() => {
        _customersService.update(req.headers['selected-company'], req.params.customer_id, req.body.name, req.body.cpf, req.body.birthday, req.body.tel, req.body.image, req.body.email).then(() => {
            let response = functions.createResponse("Cliente atualizado com sucesso", null, "PATCH", 200);
            return res.status(200).send(response);
        }).catch((error) => sendError(req, res, error, 500));
    }).catch((error) => sendError(req, res, error, 403));
});

router.get("/:customer_id", login, validate.validateCompanyAccess, (req, res) => {
    _customersService.get(req.params.customer_id, req.headers['selected-company']).then((customer) => {
        let response = functions.createResponse("Retorno do cliente", customer, "GET", 200);
        return res.status(200).send(response);
    }).catch((error) => sendError(req, res, error, 500));
});

router.get("/", login, validate.validateCompanyAccess, (req, res) => {
    _customersService.getAllByCompany(req.headers['selected-company']).then((customers) => {
        let response = functions.createResponse("Retorno dos clientes da empresa", customers, "GET", 200);
        return res.status(200).send(response);
    }).catch((error) => sendError(req, res, error));
});

router.post("/find", login, validate.validateCompanyAccess, (req, res) => {
    _customersService.find(req.headers['selected-company'], req.body.search_string).then((customers) => {
        let response = functions.createResponse("Retorno dos clientes da empresa", customers, "POST", 200);
        return res.status(200).send(response);
    }).catch((error) => sendError(req, res, error, 500));
});

module.exports = router;
