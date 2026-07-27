// Backend\middlewares\auth.js
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const config = require("../config/config");

exports.protect = async (req, res, next) => {
  let token = req.cookies.auth_token; // Main token cookie (legacy)


  

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.split(" ")[1];
    console.log("Token from Authorization header");
  }

  if (!token) {
    // Check for role from header (sent by frontend)
    const activeRole = req.headers["x-active-role"];
    console.log("Active Role from Header:", activeRole);

    if (
      activeRole &&
      ["client", "admin", "superadmin", "agent"].includes(activeRole)
    ) {
      token = req.cookies[`auth_token_${activeRole}`];
    }
  }

  if (!token) {
    // Get the requested URL path
    const url = req.originalUrl || req.url;
    console.log("Requested URL:", url);

    // Determine which role this endpoint belongs to
    let expectedRole = null;

    if (url.startsWith("/api/admin") || url.includes("/admin")) {
      expectedRole = "admin";
    } else if (
      url.startsWith("/api/superadmin") ||
      url.includes("/superadmin")
    ) {
      expectedRole = "superadmin";
    } else if (url.startsWith("/api/agent") || url.includes("/agent")) {
      expectedRole = "agent";
    } else if (url.startsWith("/api/client") || url.includes("/client")) {
      expectedRole = "client";
    }

    // First try to get token for the expected role
    if (expectedRole) {
      token = req.cookies[`auth_token_${expectedRole}`];
    }

    // If no role-specific token found, try all (fallback for general endpoints)
    if (!token) {
      const roleCookies = ["admin", "superadmin", "agent", "client"];

      for (const role of roleCookies) {
        const roleToken = req.cookies[`auth_token_${role}`];

        if (roleToken) {
          token = roleToken;
          break;
        }
      }
    }
  }
  // Check if token exists
  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Not authorized Token  to access this route",
    });
  }

  try {
    const decoded = jwt.verify(token, config.JWT_SECRET);

    // CRITICAL FIX: Handle impersonation from token
    let userId = decoded.userId || decoded.id;

    // Check if this is an impersonation token
    if (decoded.impersonatedBy) {
      console.log(
        `Impersonation detected: Admin ${decoded.impersonatedBy} impersonating user ${userId}`,
      );
      // You might want to log this for audit purposes
    }

    const user = await User.findById(decoded.userId).select("-password");

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User not found",
      });
    }

    // Add impersonation flag to request if needed
    if (decoded.impersonatedBy) {
      req.isImpersonating = true;
      req.impersonatedBy = decoded.impersonatedBy;
    }

    req.user = user;
    next();
  } catch (error) {
    res.status(401).json({
      success: false,
      message: error.message,
    });
  }
};

exports.authorize = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `User role ${req.user.role} is not authorized to access this route`,
      });
    }
    next();
  };
};
