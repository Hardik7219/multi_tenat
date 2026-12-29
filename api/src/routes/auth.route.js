import express from "express";
import {
    createUser,
    loginUser,
    fetchProfile,
    updateProfile,
    deleteUser,
} from "../controllers/auth.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";

const route = express.Router();

route.post("/signup", createUser);
route.post("/login", loginUser);

route.get("/profile", authenticate, fetchProfile);
route.patch("/profile", authenticate, updateProfile);
route.delete("/profile", authenticate, deleteUser);

export default route;