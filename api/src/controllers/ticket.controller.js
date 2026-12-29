import { Ticket } from "../models/ticket.model.js";
import { Tenancy } from "../models/tenancy.model.js";
import { OrganizationMember } from "../models/OrganizationMember.model.js";
import mongoose from "mongoose";
import { createMessage } from "../services/chat.service.js";
import { generateAIResponse } from "../services/aiReply.service.js";

export async function createTicket(req, res) {
    try {
        const { title, description, tenantId } = req.body;
        const userId = req.user.id;

        if (!tenantId || !mongoose.isValidObjectId(tenantId)) {
            return res.status(400).json({
                message: "A valid tenantId is required",
            });
        }

        const activeTenant = await Tenancy.findOne({
            _id: tenantId,
            status: "active",
        }).lean();

        if (!activeTenant) {
            return res.status(404).json({
                message: "Active organization not found",
            });
        }

        const cleanTitle = typeof title === "string" ? title.trim() : "";
        const cleanDescription = typeof description === "string" ? description.trim() : "";

        if (!cleanTitle && !cleanDescription) {
            return res.status(400).json({
                message: "Title or description is required",
            });
        }

        const ticket = await Ticket.create({
            tenantId,
            title: cleanTitle,
            description: cleanDescription,
            createdBy: userId,
        });

        const initialContent =
            cleanTitle && cleanDescription
                ? `${cleanTitle}\n\n${cleanDescription}`
                : cleanTitle || cleanDescription;

        const initialMessage = await createMessage({
            tenantId: ticket.tenantId,
            ticketId: ticket._id,
            senderId: userId,
            senderType: "customer",
            content: initialContent,
        });

        if (req.io) {
            req.io.to(`ticket:${ticket._id}`).emit("new_message", initialMessage);
        }

        res.status(201).json({
            message: "Ticket created successfully",
            ticket,
            initialMessage,
        });

        generateAIResponse({
            ticket: ticket.toObject(),
            userMessageId: initialMessage._id,
            userMessage: initialContent,
            io: req.io,
            createMessage,
        }).catch((err) => {
            console.error("[RAG] Initial AI generation failed:", err.message);
        });
    } catch (error) {
        console.error("CREATE TICKET ERROR:", error);

        return res.status(500).json({
            message: "Failed to create ticket",
        });
    }
}


export async function fetchTicket(req, res) {
    try {
        const { ticketId } = req.params;
        const userId = req.user.id;

        if (!mongoose.isValidObjectId(ticketId)) {
            return res.status(400).json({ message: "Invalid ticket ID" });
        }

        const ticket = await Ticket.findOne({
            _id: ticketId,
            createdBy: userId,
        });

        if (!ticket) {
            return res.status(404).json({ message: "Ticket not found" });
        }

        return res.status(200).json({ ticket });
    } catch (error) {
        console.error("FETCH TICKET ERROR:", error);
        return res.status(500).json({ message: "Failed to fetch ticket" });
    }
}


export async function fetchAllTickets(req, res) {
    try {

        const userId = req.user.id;

        const tickets = await Ticket.find({
            createdBy: userId
        })
        return res.status(200).json({ tickets });
    } catch (error) {
        console.error("FETCH ALL TICKETS ERROR:", error);
        return res.status(500).json({ message: "Failed to fetch tickets" });
    }
}


export async function fetchTenantTickets(req, res) {
    try {
        const { tenantId } = req.params;
        const userId = req.user.id;

        if (!tenantId || !mongoose.isValidObjectId(tenantId)) {
            return res.status(400).json({
                message: "Invalid tenant ID",
            });
        }

        const tickets = await Ticket.find({
            tenantId,
            createdBy: userId,
        }).sort({ createdAt: -1 });

        return res.status(200).json({
            tickets,
        });
    } catch (error) {
        console.error("FETCH TENANT TICKETS ERROR:", error);
        return res.status(500).json({ message: "Failed to fetch tickets" });
    }
}

export async function updateTicket(req, res) {
    try {
        const { ticketId } = req.params;
        const userId = req.user.id;
        const { title, description, priority, status } = req.body;

        if (!mongoose.isValidObjectId(ticketId)) {
            return res.status(400).json({ message: "Invalid ticket ID" });
        }

        const existingTicket = await Ticket.findById(ticketId).lean();
        if (!existingTicket) {
            return res.status(404).json({ message: "Ticket not found" });
        }

        const isCreator = existingTicket.createdBy.toString() === String(userId);
        const membership = await OrganizationMember.findOne({
            tenantId: existingTicket.tenantId,
            userId,
            status: "active",
            role: { $in: ["owner", "admin", "agent"] },
        }).lean();

        if (!isCreator && !membership) {
            return res.status(404).json({ message: "Ticket not found" });
        }

        const triesProtectedField = priority !== undefined || status !== undefined;
        if (triesProtectedField && (isCreator || !membership)) {
            return res.status(403).json({
                message: "Ticket creator cannot change status or priority",
            });
        }

        const allowedUpdates = {};

        if (title !== undefined) allowedUpdates.title = title;
        if (description !== undefined) allowedUpdates.description = description;
        if (priority !== undefined) allowedUpdates.priority = priority;
        if (status !== undefined) allowedUpdates.status = status;

        if (Object.keys(allowedUpdates).length === 0) {
            return res.status(400).json({ message: "No valid updates provided" });
        }

        const ticket = await Ticket.findByIdAndUpdate(
            ticketId,
            {
                $set: allowedUpdates,
            },
            {
                new: true,
                runValidators: true,
            }
        );

        return res.status(200).json({
            message: "Ticket updated successfully",
            ticket,
        });
    } catch (error) {
        console.error("UPDATE TICKET ERROR:", error);
        return res.status(500).json({ message: "Failed to update ticket" });
    }
}

export async function deleteTicket(req, res) {
    try {
        const { ticketId } = req.params;
        const userId = req.user.id;

        if (!mongoose.isValidObjectId(ticketId)) {
            return res.status(400).json({ message: "Invalid ticket ID" });
        }

        const existingTicket = await Ticket.findById(ticketId).lean();
        if (!existingTicket) {
            return res.status(404).json({ message: "Ticket not found" });
        }

        const isCreator = existingTicket.createdBy.toString() === String(userId);
        const membership = await OrganizationMember.findOne({
            tenantId: existingTicket.tenantId,
            userId,
            status: "active",
            role: { $in: ["owner", "admin"] },
        }).lean();

        if (!isCreator && !membership) {
            return res.status(404).json({ message: "Ticket not found" });
        }

        if (isCreator || !membership) {
            return res.status(403).json({
                message: "Ticket creator cannot delete this ticket",
            });
        }

        await Ticket.findByIdAndDelete(ticketId);

        return res.status(200).json({
            message: "Ticket deleted successfully",
        });
    } catch (error) {
        console.error("DELETE TICKET ERROR:", error);
        return res.status(500).json({ message: "Failed to delete ticket" });
    }
}