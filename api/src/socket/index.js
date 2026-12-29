/**
 * Socket.IO handler for the real-time chat system.
 *
 * Room strategy:
 *   Each ticket has its own Socket.IO room: "ticket:<ticketId>"
 *   Clients join on mount, leave on unmount.
 *
 * Authentication:
 *   The JWT is validated in the `connection` handshake via auth.token.
 *   This mirrors the HTTP middleware but runs server-side during the
 *   WebSocket upgrade, preventing unauthenticated connections.
 *
 * AI_HOOK:
 *   When an AI pipeline is added, the AI service emits "new_message"
 *   to the room with senderType "ai" after processing.
 *   No changes to this file are needed — just emit from the AI worker.
 */

import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { Ticket } from "../models/ticket.model.js";
import { OrganizationMember } from "../models/OrganizationMember.model.js";
import { getJwtSecret } from "../utils/jwtSecret.js";

export async function canAccessTicket(ticketId, userId) {
    if (!ticketId || !mongoose.isValidObjectId(ticketId) || !userId) {
        return false;
    }

    const ticket = await Ticket.findById(ticketId).select("tenantId createdBy").lean();
    if (!ticket) {
        return false;
    }

    if (ticket.createdBy.toString() === String(userId)) {
        return true;
    }

    const membership = await OrganizationMember.findOne({
        tenantId: ticket.tenantId,
        userId,
        status: "active",
    })
        .select("_id")
        .lean();

    return Boolean(membership);
}

export function initSocket(io) {
    io.use((socket, next) => {
        try {
            const token = socket.handshake.auth?.token;
            if (!token) {
                return next(new Error("Authentication required"));
            }

            const decoded = jwt.verify(token, getJwtSecret());

            socket.user = { id: decoded.id };
            next();
        } catch {
            next(new Error("Invalid or expired token"));
        }
    });

    io.on("connection", (socket) => {
        console.log(`[Socket] Connected: ${socket.user.id}`);

        socket.on("join_ticket", async ({ ticketId } = {}) => {
            try {
                const allowed = await canAccessTicket(ticketId, socket.user.id);
                if (!allowed) {
                    socket.emit("socket_error", { message: "Forbidden: cannot join this ticket" });
                    return;
                }
                const room = `ticket:${ticketId}`;
                socket.join(room);
                console.log(`[Socket] ${socket.user.id} joined room ${room}`);
            } catch {
                socket.emit("socket_error", { message: "Failed to join ticket room" });
            }
        });

        socket.on("leave_ticket", ({ ticketId } = {}) => {
            if (!ticketId) return;
            const room = `ticket:${ticketId}`;
            socket.leave(room);
            console.log(`[Socket] ${socket.user.id} left room ${room}`);
        });

        socket.on("typing", async ({ ticketId, isTyping } = {}) => {
            try {
                const allowed = await canAccessTicket(ticketId, socket.user.id);
                if (!allowed) {
                    return;
                }
                socket
                    .to(`ticket:${ticketId}`)
                    .emit("user_typing", { userId: socket.user.id, isTyping });
            } catch {
                // Ignore unauthorized/failed typing events
            }
        });

        socket.on("disconnect", () => {
            console.log(`[Socket] Disconnected: ${socket.user.id}`);
        });
    });
}
