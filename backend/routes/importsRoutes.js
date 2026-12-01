const express = require("express");
const router = express.Router();
const imports = require("../controllers/importsController");

// Import de messages Discord (bot discord-bot/) : éditeurs et admins (middlewares/authorize.js), droits fins dans le contrôleur
router.post("/discord", imports.discord);

module.exports = router;
