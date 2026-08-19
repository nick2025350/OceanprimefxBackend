const Account = require("../../models/client/Account");
const { metaApi } = require("../../API/metaApi");
const User = require("../../models/User");
const Group = require("../../models/Group");
const axios = require("axios");
const mt5AccountWebSocketService = require("../../services/mt5AccountWebSocketService");
const { fetchLiveBalancesFromRest } = require("../../services/mt5RestFallback");
require("dotenv").config();

// Helper function to generate a random MT5 account with format YYMMDD + 3 random digits
const generateRandomMT5Account = () => {
  const today = new Date();
  const formattedDate =
    today.getFullYear().toString().slice(-2) + // Last 2 digits of year
    String(today.getMonth() + 1).padStart(2, "0") + // Month (01-12)
    String(today.getDate()).padStart(2, "0"); // Date (01-31)

  // Generate random 3-digit number (100-999)
  const randomDigits = String(Math.floor(Math.random() * 900) + 100);

  return formattedDate + randomDigits;
};

// @desc    Create a new trading account
// @route   POST /api/accounts/create
// @access  Private
// @desc    Create a new trading account
// @route   POST /api/accounts/create
// @access  Private
exports.createAccount = async (req, res) => {
  try {
    const {
      leverage,
      accountType,
      platform, // ✅ ADDED: Extract platform from request body
      customMT5Account,
      masterPassword,
      investorPassword,
    } = req.body;
    console.log("Req.body:", req.body);

    // Get user details
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Create account name from user first and last name
    const name = `${user.firstName} ${user.lastName}`;

    // ✅ Get Group details using the value field (which contains the MT5 group path)
    const group = await Group.findOne({ value: accountType });
    if (!group) {
      console.error(`Group not found for value: ${accountType}`);
      return res.status(404).json({
        success: false,
        message: `Account Type not found for: ${accountType}`,
      });
    }

    const accountName = group.name; // Friendly name (e.g., "PROEDGE")
    const mt5GroupPath = group.value; // MT5 group path (e.g., "SK GROUP\\M8\\GROUP8")

    console.log("Friendly Name (accountName):", accountName);
    console.log("MT5 Group Path (for API):", mt5GroupPath);

    // Generate a random MT5 account number
    const mt5Account = customMT5Account || generateRandomMT5Account();

    // Check if account already exists in our database
    const existingAccount = await Account.findOne({ mt5Account });
    if (existingAccount) {
      return res.status(409).json({
        success: false,
        message: "Account number already exists. Please try again.",
      });
    }

    // ✅ FIX: Extract country name from object or use directly if string
    let countryName = user.country;
    if (typeof user.country === "object" && user.country !== null) {
      countryName = user.country.name || user.country.state || "Unknown";
    }

    // ✅ FIX: Ensure phone is a string
    const phoneNumber = String(user.phone || "");

    // Create payload for external API
    const externalAPIPayload = {
      Manager_Index: Number(process.env.Manager_Index || 1),
      MT5Account: String(mt5Account),
      Name: name,

      // ✅ FIX 1: correct MT5 key
      Group_Name: mt5GroupPath,

      // ✅ FIX 2: MT5 expects string
      Leverage: String(leverage),

      // (leave commented fields untouched)
      // Master_Pwd: masterPassword || "",
      // Investor_Pwd: investorPassword || "",
      // EMail: user.email,
      // Phone: phoneNumber,
      // Country: countryName,
    };

    console.log("📤 Sending Payload to MT5:");
    console.log(JSON.stringify(externalAPIPayload, null, 2));
    console.log("Group being sent to MT5:", mt5GroupPath);

    // Call external API to create account
    let externalAPIResponse;
    try {
      externalAPIResponse = await metaApi.post(`/Adduser`, externalAPIPayload);

      console.log("🔥 MT5 API Response:", externalAPIResponse.data);

      // Check for success in multiple formats (success boolean or status string)
      const isSuccess =
        externalAPIResponse.data.success === true ||
        externalAPIResponse.data.status === "success" ||
        externalAPIResponse.data.status === "Success";

      if (!isSuccess) {
        console.error(
          "MT5 API returned non-success status:",
          externalAPIResponse.data,
        );
        return res.status(400).json({
          success: false,
          message:
            externalAPIResponse.data.Message ||
            externalAPIResponse.data.message ||
            "Failed to create account in external system",
          details: externalAPIResponse.data,
        });
      }
    } catch (apiError) {
      console.log("🔥 MT5 ERROR RESPONSE:", apiError.response?.data);
      console.error(`⚠️ Error in external API call: ${apiError.message}`);
      console.error(
        `Status: ${apiError.response?.status}, Data:`,
        apiError.response?.data,
      );

      const errorMessage =
        apiError.response?.data?.ERR_Message ||
        apiError.response?.data?.message ||
        "";

      if (errorMessage.includes("User with the same login already exists")) {
        return res.status(409).json({
          success: false,
          message:
            "Account number already exists in external system. Please try again.",
        });
      }

      // ✅ Better error message for permissions error
      if (
        errorMessage.includes("Not enough permissions") ||
        errorMessage.includes("ERR_PERMISSIONS")
      ) {
        return res.status(500).json({
          success: false,
          message:
            "MT5 API Permission Error: Please check Manager_Index credentials and API permissions",
          error: errorMessage,
          details: apiError.response?.data || "No additional details",
          hint: `Attempted to create account in group: ${mt5GroupPath}`,
        });
      }

      return res.status(500).json({
        success: false,
        message: "Error contacting external API",
        error: apiError.message,
        details: apiError.response?.data || "No additional details",
      });
    }

    const externalAPIResult = {
      master_pwd: masterPassword || externalAPIResponse.data.Master_Pwd,
      investor_pwd: investorPassword || externalAPIResponse.data.Investor_Pwd,
    };

    const passwordsForNotification = {
      investor_pwd: externalAPIResult.investor_pwd,
      master_pwd: externalAPIResult.master_pwd,
    };

    // Create account in the database
    const account = await Account.create({
      user: req.user.id,
      mt5Account,
      name,
      leverage,
      groupName: accountType, // Store the MT5 group path
      accountType: accountName, // Store the friendly name
      investor_pwd: externalAPIResult.investor_pwd,
      master_pwd: externalAPIResult.master_pwd,
      platform, // ✅ FIXED: Now platform is properly extracted from req.body
      balance: 0,
      equity: 0,
      status: true,
      managerIndex: process.env.Manager_Index || "1",
    });

    // Populate user data for notifications
    await account.populate("user", "firstname lastname email");

    // Trigger notifications for new account creation
    if (req.notificationTriggers) {
      await req.notificationTriggers.handleAccountCreated({
        ...account.toObject(),
        user: req.user.id,
        ...passwordsForNotification, // ✅ Add passwords back
      });
    }

    res.status(201).json({
      success: true,
      data: account,
    });
  } catch (error) {
    console.error("Error creating account:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// @desc    Get all user accounts
// @route   GET /api/accounts
// @access  Private
exports.getAccounts = async (req, res) => {
  try {
    const accounts = await Account.find({ user: req.user.id }).sort({
      createdAt: -1,
    });

    // Overlay the freshest balance/equity — from the MT5 websocket cache if
    // it has live data, otherwise from a direct REST poll — instead of only
    // ever returning whatever the DB last had.
    const liveAccounts = mt5AccountWebSocketService.getUserAccountsSnapshot(req.user.id);
    if (liveAccounts) {
      const liveByMt5Account = new Map(liveAccounts.map((a) => [String(a.mt5Account), a]));
      for (const account of accounts) {
        const live = liveByMt5Account.get(String(account.mt5Account));
        if (live) {
          account.balance = live.balance;
          account.equity = live.equity;
        }
      }
    } else if (accounts.length > 0) {
      try {
        const restBalances = await fetchLiveBalancesFromRest(accounts);
        for (const account of accounts) {
          const live = restBalances.get(Number(account.mt5Account));
          if (live) {
            account.balance = live.balance;
            account.equity = live.equity;
          }
        }
      } catch (err) {
        console.error("MT5 REST fallback error in getAccounts:", err.message);
      }
    }

    res.status(200).json({
      success: true,
      count: accounts.length,
      data: accounts,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// @desc    Get single account
// @route   GET /api/accounts/:id
// @access  Private
exports.getAccount = async (req, res) => {
  try {
    console.log("Fetching account with ID:", req.params.accountId);
    const account = await Account.findOne({
      _id: req.params.accountId,
      user: req.user.id,
    });

    if (!account) {
      return res.status(404).json({
        success: false,
        message: "Account not found",
      });
    }

    res.status(200).json({
      success: true,
      data: account,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// Add this new function after your existing functions
// @desc    Update account passwords
// @route   PUT /api/accounts/:accountId/passwords
// @access  Private
exports.updateAccountPasswords = async (req, res) => {
  try {
    const { accountId } = req.params;
    const { investor_pwd, master_pwd } = req.body;

    // Find the account
    const account = await Account.findOne({
      _id: accountId,
      user: req.user.id,
    });

    if (!account) {
      return res.status(404).json({
        success: false,
        message: "Account not found",
      });
    }

    const updateData = {};
    let hasUpdates = false;

    // Update investor password if provided
    if (investor_pwd) {
      try {
        const investorResponse = await metaApi.get(`/ChangeInvesterPassword`, {
          params: {
            Manager_Index: process.env.Manager_Index || "1",
            Account: account.mt5Account,
            password: investor_pwd,
          },
        });
        console.log(
          "Investor Password Update Response:",
          investorResponse.data,
        );
        // Check for success in multiple formats
        const isInvestorSuccess =
          investorResponse.data.success === true ||
          investorResponse.data.status === "success" ||
          investorResponse.data.status === "Success";

        if (isInvestorSuccess) {
          updateData.investor_pwd = investor_pwd;
          hasUpdates = true;
        } else {
          return res.status(400).json({
            success: false,
            message: `Failed to update investor password: ${
              investorResponse.data.Message ||
              investorResponse.data.message ||
              "Unknown error"
            }`,
          });
        }
      } catch (apiError) {
        return res.status(500).json({
          success: false,
          message: "Error updating investor password in external system",
          error: apiError.response?.data?.message || apiError.message,
        });
      }
    }

    // Update master password if provided
    if (master_pwd) {
      try {
        const masterResponse = await metaApi.get(`/ChangeMasterPassword`, {
          params: {
            Manager_Index: process.env.Manager_Index || "1",
            Account: account.mt5Account,
            password: master_pwd,
          },
        });

        // Check for success in multiple formats
        const isMasterSuccess =
          masterResponse.data.success === true ||
          masterResponse.data.status === "success" ||
          masterResponse.data.status === "Success";

        if (isMasterSuccess) {
          updateData.master_pwd = master_pwd;
          hasUpdates = true;
        } else {
          return res.status(400).json({
            success: false,
            message: `Failed to update master password: ${
              masterResponse.data.Message ||
              masterResponse.data.message ||
              "Unknown error"
            }`,
          });
        }
      } catch (apiError) {
        console.error("Error updating master password:", apiError);
        return res.status(500).json({
          success: false,
          message: "Error updating master password in external system",
          error: apiError.response?.data?.message || apiError.message,
        });
      }
    }

    // Update database if any passwords were successfully changed
    if (hasUpdates) {
      const updatedAccount = await Account.findByIdAndUpdate(
        accountId,
        updateData,
        { new: true },
      );

      // Populate user data for notifications
      await updatedAccount.populate("user", "firstname lastname email");

      // Trigger notifications for password change
      if (req.notificationTriggers) {
        await req.notificationTriggers.handlePasswordChanged({
          ...updatedAccount.toObject(),
          user: req.user.id,
          changedPasswords: Object.keys(updateData),
        });
      }

      res.status(200).json({
        success: true,
        data: updatedAccount,
        message: "Password(s) updated successfully",
      });
    } else {
      res.status(400).json({
        success: false,
        message: "No passwords were updated",
      });
    }
  } catch (error) {
    console.error("Error updating account passwords:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message,
    });
  }
};

// @desc    Get user accounts for copy request
// @route   GET /api/accounts/copy-accounts
// @access  Private (Client)
exports.getUserAccountsForCopy = async (req, res) => {
  try {
    const userId = req.user._id;

    // Get user accounts sorted by updatedAt descending
    const accounts = await Account.find({ user: userId })
      .select("mt5Account accountType updatedAt")
      .sort({ updatedAt: -1 });

    res.status(200).json({
      success: true,
      count: accounts.length,
      data: accounts,
    });
  } catch (error) {
    console.error("Get user accounts for copy error:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};
