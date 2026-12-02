const express = require("express");
const router = express.Router();
const devtools = require("../controllers/devtoolsController");

// Outils de test (page /devtools) : super admins seulement (middlewares/authorize.js)
router.post("/reorder-threads", devtools.reorderThreads);
router.post("/optimize-images", devtools.optimizeImages);
router.get("/jobs/:id", devtools.job);

module.exports = router;
