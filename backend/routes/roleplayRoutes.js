const express = require("express");
const router = express.Router();
const roleplay = require("../controllers/roleplayController");

// Pièces jointes d'un envoi : une image (5 Mo) et/ou un son (20 Mo), joints au dernier message
const { uploadAttachments } = roleplay;

// Roleplay écrit. Écriture : éditeurs et admins (middlewares/authorize.js), droits fins dans le contrôleur.
// Modifier / supprimer un message : routes communes /api/messages/:id (routes/messagesRoutes.js).
router.get("/overview", roleplay.overview);
// Lieu actuel de chaque personnage (dernier message dans un fil)
router.get("/positions", roleplay.positions);
router.get("/sounds", roleplay.sceneSounds);
router.get("/places/:placeId/messages", roleplay.listMessages);
router.post("/places/:placeId/messages", uploadAttachments, roleplay.createMessages);
router.put("/places/:placeId/read", roleplay.markRead);
router.get("/characters/:characterId", roleplay.characterActivity);
router.get("/episodes/:episodeId/scenes", roleplay.episodeScenes);
router.put("/episodes/:episodeId/scenes", roleplay.setEpisodeScenes);
// Ordre de lecture d'une histoire : scènes de roleplay et épisodes à récit écrit (bouton « Commencer l'histoire »)
router.get("/stories/:storyId/reading", roleplay.storyReading);
router.post("/scenes", roleplay.createScene);
router.get("/scenes/:id", roleplay.getScene);
// Scène hors roleplay : messages écrits directement dans la scène
router.post("/scenes/:id/messages", uploadAttachments, roleplay.createSceneMessages);
router.get("/scenes/:id/neighbours", roleplay.sceneNeighbours);
router.put("/scenes/:id", roleplay.updateScene);
router.delete("/scenes/:id", roleplay.deleteScene);

module.exports = router;
