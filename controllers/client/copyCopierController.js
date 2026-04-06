const Account = require("../../models/client/Account");
const axios = require("axios");
const config = require("../../config/config");

const COPY_API_URL = process.env.COPY_API_URL || "https://copyapi.infoapi.biz";

// Get all masters and their copiers for a user
exports.getMastersAndCopiers = async (req, res) => {
  try {
    let userAccounts;

    // Check if user is admin
    if (req.user.role === "admin") {
      // If admin, get all accounts from Account table
      userAccounts = await Account.find({}).select("mt5Account");
    } else {
      // If regular user, get only their accounts
      userAccounts = await Account.find({
        user: req.user.id,
      }).select("mt5Account");
    }

    // Extract account numbers and convert to numbers
    const accountNumbers = userAccounts.map((account) =>
      parseInt(account.mt5Account)
    );

    // If no accounts found, return empty response
    if (!accountNumbers || accountNumbers.length === 0) {
      return res.status(200).json({
        success: true,
        count: 0,
        data: [],
        message:
          req.user.role === "admin"
            ? "No accounts found in the system"
            : "No accounts found for this user",
      });
    }

    // Get user's copier accounts from database or request
    // For now, using example accounts - you'll need to get these from your user model
    const copierAccounts = accountNumbers;

    const response = await axios.post(
      `${COPY_API_URL}/api/getAllCopierDetailsByAccouts`,
      {
        copiers: copierAccounts,
      }
    );

    if (response.data.status === "success") {
      return res.status(200).json({
        success: true,
        data: response.data.masterAccounts,
      });
    }

    return res.status(400).json({
      success: false,
      message: "Failed to fetch master accounts",
    });
  } catch (error) {
    console.error("Error fetching masters and copiers:", error);
    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// Get trade history for specific copier accounts
exports.getTradeHistory = async (req, res) => {
  try {
    const { copierAccounts, page = 1, pageSize = 10 } = req.body;

    if (!copierAccounts || !Array.isArray(copierAccounts)) {
      return res.status(400).json({
        success: false,
        message: "Copier accounts are required",
      });
    }

    const response = await axios.post(
      `${COPY_API_URL}/api/getCopiersTradeHistoryByAccountsByPage`,
      {
        copierAccounts: copierAccounts,
        page: parseInt(page),
        page_size: parseInt(pageSize),
      }
    );

    if (!response.data.error) {
      return res.status(200).json({
        success: true,
        data: response.data,
      });
    }

    return res.status(400).json({
      success: false,
      message: "Failed to fetch trade history",
    });
  } catch (error) {
    console.error("Error fetching trade history:", error);
    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// Unlink copier account
exports.unlinkCopier = async (req, res) => {
  try {
    const { mt5Account } = req.body;

    if (!mt5Account) {
      return res.status(400).json({
        success: false,
        message: "MT5 account number is required",
      });
    }

    // Create form data
    const FormData = require("form-data");
    const formData = new FormData();
    formData.append("mt5Account", mt5Account.toString());

    const response = await axios.post(
      `${COPY_API_URL}/api/deleteUserAccount`,
      formData,
      {
        headers: {
          ...formData.getHeaders(),
        },
      }
    );

    if (response.data.message === "user accounts deleted.") {
      return res.status(200).json({
        success: true,
        message: "Copier account unlinked successfully",
      });
    }

    return res.status(400).json({
      success: false,
      message: "Failed to unlink copier account",
    });
  } catch (error) {
    console.error("Error unlinking copier:", error);
    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// Check if copier has open trades
exports.checkOpenTrades = async (req, res) => {
  try {
    const { copierAccounts } = req.body;

    const response = await axios.post(
      `${COPY_API_URL}/api/getCopiersTradeHistoryByAccountsByPage`,
      {
        copierAccounts: copierAccounts,
        page: 1,
        page_size: 100, // Get more trades to check for open ones
      }
    );

    if (!response.data.error) {
      const openTrades = response.data.trades.filter((trade) =>
        trade.associated_trades.some(
          (assocTrade) =>
            assocTrade.Close_Time === null &&
            copierAccounts.includes(assocTrade.MT5Account)
        )
      );

      return res.status(200).json({
        success: true,
        hasOpenTrades: openTrades.length > 0,
        openTradesCount: openTrades.length,
      });
    }

    return res.status(400).json({
      success: false,
      message: "Failed to check open trades",
    });
  } catch (error) {
    console.error("Error checking open trades:", error);
    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};
