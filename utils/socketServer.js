// Backend/utils/socketServer.js (Integrated Chat + Notifications)
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const config = require('../config/config');
const User = require('../models/User');
const NotificationService = require('../services/notificationService');
const NotificationTriggers = require('../services/notificationTriggers');

/**
 * Set up WebSocket server for real-time chat and notifications
 * @param {Object} server - HTTP server instance
 */
const setupWebSocket = (server) => {
    const io = new Server(server, {
        cors: {
            origin: "*", // You can change this to config.CLIENT_URL for production
            methods: ["GET", "POST"],
            credentials: true
        },
        transports: ['websocket', 'polling']
    });

    // Create notification service instances
    const notificationService = new NotificationService(io);
    const notificationTriggers = new NotificationTriggers(io);

    // Attach services to io for access in other parts of the app
    io.notificationService = notificationService;
    io.notificationTriggers = notificationTriggers;

    // Authentication middleware for Socket.io - Modified to work with userId
    io.use(async (socket, next) => {
        try {
            // Get userId from query parameter (instead of token)
            const userId = socket.handshake.query.userId;

            if (!userId) {
                console.error('Authentication error: User ID not provided');
                return next(new Error('Authentication error: User ID not provided'));
            }

            // Get user from database using userId
            const user = await User.findById(userId).select('-password');

            if (!user) {
                console.error('Authentication error: User not found with ID:', userId);
                return next(new Error('Authentication error: User not found'));
            }

            // Attach the user to the socket
            socket.user = user;
            socket.userId = user._id.toString(); // For notification compatibility

            console.log(`Socket authenticated: ${user.firstname} ${user.lastname} (ID: ${user._id})`);
            next();
        } catch (error) {
            console.error('Socket authentication error:', error);
            return next(new Error('Authentication error: ' + error.message));
        }
    });

    // Handle connections
    io.on('connection', (socket) => {
        console.log(`✅ User connected: ${socket.user.firstname} ${socket.user.lastname} (Role: ${socket.user.role})`);

        // ==================== NOTIFICATION FUNCTIONALITY ====================

        // Join user to their personal notification room
        socket.join(`user_${socket.userId}`);
        console.log(`📢 User joined personal notification room: user_${socket.userId}`);

        // Join admin users to admin notification room
        if (['admin', 'superadmin'].includes(socket.user.role)) {
            socket.join('admin_room');
            console.log(`👑 Admin joined admin notification room: ${socket.user.firstname}`);
        }

        // Handle notification events
        socket.on('markNotificationAsRead', async (data) => {
            try {
                const { notificationId } = data;
                await notificationService.markAsRead(notificationId, socket.userId);
                console.log(`✅ Notification marked as read: ${notificationId} for user ${socket.userId}`);
            } catch (error) {
                console.error('Error marking notification as read:', error);
                socket.emit('error', { message: 'Failed to mark notification as read' });
            }
        });

        socket.on('markAllNotificationsAsRead', async () => {
            try {
                await notificationService.markAllAsRead(socket.userId);
                console.log(`✅ All notifications marked as read for user: ${socket.userId}`);
            } catch (error) {
                console.error('Error marking all notifications as read:', error);
                socket.emit('error', { message: 'Failed to mark all notifications as read' });
            }
        });

        socket.on('deleteNotification', async (data) => {
            try {
                const { notificationId } = data;
                await notificationService.deleteNotification(notificationId, socket.userId);
                console.log(`🗑️ Notification deleted: ${notificationId}`);
            } catch (error) {
                console.error('Error deleting notification:', error);
                socket.emit('error', { message: 'Failed to delete notification' });
            }
        });

        // ==================== CHAT/TICKET FUNCTIONALITY ====================

        // Join ticket room for chat
        socket.on('joinTicket', (data) => {
            const ticketId = data.ticketId;

            if (!ticketId) {
                socket.emit('error', { message: 'Ticket ID is required' });
                return;
            }

            socket.join(`ticket:${ticketId}`);
            console.log(`📢 User ${socket.user.firstname} joined ticket room: ${ticketId}`);

            // Send confirmation
            socket.emit('joinedTicket', { ticketId });
        });

        // Leave ticket room
        socket.on('leaveTicket', (data) => {
            const ticketId = data.ticketId;

            if (!ticketId) {
                socket.emit('error', { message: 'Ticket ID is required' });
                return;
            }

            socket.leave(`ticket:${ticketId}`);
            console.log(`👋 User ${socket.user.firstname} left ticket room: ${ticketId}`);
        });

        // Handle new message in ticket
        socket.on('sendMessage', async (data) => {
            try {
                // Validate required fields
                if (!data.ticketId || !data.content) {
                    socket.emit('error', { message: 'Ticket ID and content are required' });
                    return;
                }

                // Create message object
                const messageData = {
                    ticketId: data.ticketId,
                    content: data.content,
                    sender: {
                        _id: socket.user._id,
                        firstname: socket.user.firstname,
                        lastname: socket.user.lastname,
                        role: socket.user.role
                    },
                    createdAt: new Date()
                };

                // Add attachment if present
                if (data.attachmentId) {
                    messageData.attachmentId = data.attachmentId;
                }

                // Emit the message to all users in the ticket room
                io.to(`ticket:${data.ticketId}`).emit('newMessage', messageData);

                console.log(`💬 Message sent to ticket ${data.ticketId} by ${socket.user.firstname}`);

                // Optional: Trigger notification for new message
                // You can uncomment this if you want notifications for every message
                /*
                if (notificationTriggers && data.ticketId) {
                    const Ticket = require('../models/Ticket');
                    const ticket = await Ticket.findById(data.ticketId)
                        .populate('createdBy', 'firstname lastname email');
                    
                    if (ticket) {
                        await notificationTriggers.handleTicketMessageAdded(
                            {
                                sender: socket.user._id,
                                content: data.content,
                                ticketId: data.ticketId
                            },
                            ticket.toObject()
                        );
                    }
                }
                */

                // Send confirmation to sender
                socket.emit('messageSent', {
                    success: true,
                    messageId: Date.now().toString(),
                    ticketId: data.ticketId
                });
            } catch (error) {
                console.error('Error handling sendMessage:', error);
                socket.emit('error', { message: 'Failed to send message: ' + error.message });
            }
        });

        // Handle typing indicator
        socket.on('typing', (data) => {
            if (!data.ticketId) return;

            socket.to(`ticket:${data.ticketId}`).emit('userTyping', {
                user: `${socket.user.firstname} ${socket.user.lastname}`,
                userId: socket.user._id,
                isTyping: data.isTyping
            });
        });

        // ==================== GENERAL EVENTS ====================

        // Handle disconnection
        socket.on('disconnect', () => {
            console.log(`❌ User disconnected: ${socket.user.firstname} ${socket.user.lastname} (ID: ${socket.userId})`);
        });

        // Send welcome message (for both notification and chat systems)
        socket.emit('connected', {
            message: 'Connected to notification and chat service',
            userId: socket.userId,
            user: {
                id: socket.user._id,
                name: `${socket.user.firstname} ${socket.user.lastname}`,
                email: socket.user.email,
                role: socket.user.role
            },
            timestamp: new Date()
        });

        // ==================== ADMIN SPECIFIC EVENTS ====================

        // Admin can join special admin rooms for notifications
        if (['admin', 'superadmin'].includes(socket.user.role)) {
            socket.on('joinAdminRoom', (roomType) => {
                if (!roomType) return;
                socket.join(`admin_${roomType}`);
                console.log(`👑 Admin ${socket.user.firstname} joined admin room: ${roomType}`);
            });

            socket.on('leaveAdminRoom', (roomType) => {
                if (!roomType) return;
                socket.leave(`admin_${roomType}`);
                console.log(`👑 Admin ${socket.user.firstname} left admin room: ${roomType}`);
            });
        }

        // ==================== UTILITY EVENTS ====================

        // Get online users count for a ticket
        socket.on('getTicketOnlineUsers', (ticketId) => {
            if (!ticketId) return;

            const room = io.sockets.adapter.rooms.get(`ticket:${ticketId}`);
            const onlineCount = room ? room.size : 0;
            socket.emit('ticketOnlineUsers', { ticketId, count: onlineCount });
        });

        // Get notification count
        socket.on('getNotificationCount', async () => {
            try {
                const Notification = require('../models/Notification');
                const unreadCount = await Notification.countDocuments({
                    recipient: socket.userId,
                    read: false
                });
                socket.emit('notificationCount', { count: unreadCount });
                console.log(`📊 Notification count for ${socket.user.firstname}: ${unreadCount}`);
            } catch (error) {
                console.error('Error getting notification count:', error);
                socket.emit('error', { message: 'Failed to get notification count' });
            }
        });

        // Health check
        socket.on('ping', () => {
            socket.emit('pong', { timestamp: new Date() });
        });
    });

    // ==================== UTILITY FUNCTIONS ====================

    // Function to send notification to specific user
    io.sendNotificationToUser = (userId, notification) => {
        if (!userId || !notification) return;
        io.to(`user_${userId}`).emit('newNotification', notification);
        console.log(`📢 Notification sent to user ${userId}`);
    };

    // Function to send notification to all admins
    io.sendNotificationToAdmins = (notification) => {
        if (!notification) return;
        io.to('admin_room').emit('newNotification', notification);
        console.log(`📢 Notification sent to all admins`);
    };

    // Function to send message to ticket room
    io.sendMessageToTicket = (ticketId, message) => {
        if (!ticketId || !message) return;
        io.to(`ticket:${ticketId}`).emit('newMessage', message);
        console.log(`💬 Message sent to ticket room: ${ticketId}`);
    };

    // Function to broadcast system notification
    io.broadcastSystemNotification = (notification) => {
        if (!notification) return;
        io.emit('systemNotification', notification);
        console.log(`📢 System notification broadcasted`);
    };

    // Function to check if user is online
    io.isUserOnline = (userId) => {
        const userRoom = io.sockets.adapter.rooms.get(`user_${userId}`);
        return userRoom && userRoom.size > 0;
    };

    // Function to get online users in a ticket
    io.getTicketOnlineUsers = (ticketId) => {
        const room = io.sockets.adapter.rooms.get(`ticket:${ticketId}`);
        return room ? Array.from(room) : [];
    };

    console.log('✅ WebSocket server initialized with userId authentication');
    return io;
};

module.exports = setupWebSocket;