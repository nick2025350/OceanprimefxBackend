// Backend/controllers/masterController.js
const Copy = require("../../models/Copy");
const Account = require("../../models/client/Account");
require("dotenv").config();
const axios = require("axios");


// @desc    Get all masters for a user
// @route   GET /api/copy-trade/masters
// @access  Private
exports.getMasters = async (req, res) => {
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

    // Call external API using environment variables
    const externalResponse = await axios.post(
      `${process.env.COPY_API_URL}/api/getMasterDetailsByAccounts`,
      {
        userId: parseInt(process.env.User_Id),
        masterAccounts: accountNumbers,
      }
    );

    if (externalResponse.data.error) {
      return res.status(400).json({
        success: false,
        message: "Error fetching data from external API",
      });
    }

    // Transform the external API data to match your frontend expectations
    const transformedData = externalResponse.data.masterAccountsData.map(
      (item) => ({
        _id: item.master.MT5Account.toString(),
        nickname: item.master.name,
        commission: item.master.commission,
        totalCopiers: item.master.totalCopiers,
        totalProfit: item.master.totalProfit,
        totalCommissionEarned: item.master.totalMasterCommission,
        accountDetails: {
          mt5Account: item.master.MT5Account.toString(),
          balance: item.master.balance,
        },
        copiers: item.copiers.map((copier) => ({
          copierUserId: {
            firstname: copier.name.split(" ")[0] || copier.name,
            lastname: copier.name.split(" ").slice(1).join(" ") || "",
          },
          copierAccountId: {
            accountNumber: copier.MT5Account.toString(),
            balance: copier.balance,
          },
          currentProfit: copier.totalProfit,
          totalCommissionPaid: copier.totalMasterCommission,
          status: "active",
        })),
        isActive: true,
        createdAt: item.master.created_at,
      })
    );

    res.status(200).json({
      success: true,
      count: transformedData.length,
      data: transformedData,
      isAdmin: req.user.role === "admin", // Optional: let frontend know if this is admin view
    });
  } catch (error) {
    console.error("Get masters error:", error);
    res.status(500).json({
      success: false,
      message: "Server error while fetching masters",
    });
  }
};

// @desc    Get single master
// @route   GET /api/copy/masters/:id
// @access  Private
exports.getMaster = async (req, res) => {
  try {
    // Use the ID from params as the MT5Account number
    console.log("Get master request for ID:", req.params.id);
    const response = await axios.get(
      `${process.env.COPY_API_URL}/api/getMasterDetailsByAccount?MT5Account=${req.params.id}`
    );

    console.log("Get master response:", response.data);

    if (!response.data.success) {
      return res.status(404).json({
        success: false,
        message: "Master not found",
      });
    }

    res.status(200).json({
      success: true,
      data: response.data.data,
    });
  } catch (error) {
    console.error("Get master error:", error);
    res.status(500).json({
      success: false,
      message: "Server error while fetching master",
    });
  }
};
// At the top of getMasters function (line ~45)
console.log("Environment Check:", {
  COPY_API_URL: process.env.COPY_API_URL,
  User_Id: process.env.User_Id,
  Manager_Index: process.env.Manager_Index,
});

// @desc    Create master
// @route   POST /api/copy/masters
// @access  Private
exports.createMaster = async (req, res) => {
  try {
    const {
      nickname,
      accountId,
      commission,
      minimumInvestment,
      publicChatLink,
      strategyDescription,
    } = req.body;

    console.log("Create Master Request:", req.body);

    // Validate required fields
    if (
      !nickname ||
      !accountId ||
      commission === undefined ||
      minimumInvestment === undefined
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Please provide nickname, account, commission, and minimum investment",
      });
    }

    // Validate commission range
    if (commission < 0 || commission > 50) {
      return res.status(400).json({
        success: false,
        message: "Commission must be between 0% and 50%",
      });
    }

    // Check if account belongs to user
    const account = await Account.findOne({
      mt5Account: accountId,
      user: req.user.id,
    });

    if (!account) {
      return res.status(404).json({
        success: false,
        message: "Account not found or does not belong to you",
      });
    }

    // Check if master already exists
    const checkExistingResponse = await checkIfMasterExists(account.mt5Account);
    if (checkExistingResponse.exists) {
      return res.status(400).json({
        success: false,
        message: "Master account already exists",
      });
    }

    // Create new master
    return await createNewMaster(req, res, account, {
      nickname,
      commission,
      minimumInvestment,
      publicChatLink,
      strategyDescription,
    });
  } catch (error) {
    console.error("Create master error:", error);
    res.status(500).json({
      success: false,
      message: "Server error while creating master",
    });
  }
};

// @desc    Update master
// @route   PUT /api/copy/masters/:id
// @access  Private
exports.updateMaster = async (req, res) => {
  try {
    const { id } = req.params; // This would be the master ID or MT5 account number
    const {
      nickname,
      commission,
      minimumInvestment,
      publicChatLink,
      strategyDescription,
    } = req.body;

    console.log("Update Master Request:", req.body, "ID:", id);

    // Validate required fields
    if (
      !nickname ||
      commission === undefined ||
      minimumInvestment === undefined
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide nickname, commission, and minimum investment",
      });
    }

    // Validate commission range
    if (commission < 0 || commission > 50) {
      return res.status(400).json({
        success: false,
        message: "Commission must be between 0% and 50%",
      });
    }

    // Find account by MT5 account number
    // If user is admin, find any account with the MT5 account number
    // If user is not admin, find account that belongs to the user
    let accountQuery = { mt5Account: id };

    if (req.user.role !== "admin") {
      accountQuery.user = req.user.id;
    }

    const account = await Account.findOne(accountQuery);

    if (!account) {
      const errorMessage =
        req.user.role === "admin"
          ? "Account not found"
          : "Account not found or does not belong to you";

      return res.status(404).json({
        success: false,
        message: errorMessage,
      });
    }

    // Check if master exists
    const checkExistingResponse = await checkIfMasterExists(account.mt5Account);
    if (!checkExistingResponse.exists) {
      return res.status(404).json({
        success: false,
        message: "Master account not found",
      });
    }

    // Update existing master
    return await updateExistingMaster(req, res, account, {
      nickname,
      commission,
      minimumInvestment,
      publicChatLink,
      strategyDescription,
    });
  } catch (error) {
    console.error("Update master error:", error);
    res.status(500).json({
      success: false,
      message: "Server error while updating master",
    });
  }
};

// @desc    Delete master
// @route   DELETE /api/copy-trade/masters/:id
// @access  Private
exports.deleteMaster = async (req, res) => {
  try {
    const { id } = req.params; // This should be the MT5 account number

    // Find account by MT5 account number to verify ownership
    const account = await Account.findOne({
      mt5Account: id,
    });

    if (!account) {
      return res.status(404).json({
        success: false,
        message: "Account not found.",
      });
    }

    // Check if master exists in external API
    const checkExistingResponse = await checkIfMasterExists(account.mt5Account);
    if (!checkExistingResponse.exists) {
      return res.status(404).json({
        success: false,
        message: "Master account not found",
      });
    }

    // Check if master has active copiers by calling external API
    // try {
    //     const masterDetailsResponse = await axios.post(`${process.env.COPY_API_URL}/api/getMasterDetailsByAccounts`, {
    //         userId: parseInt(process.env.User_Id),
    //         masterAccounts: [parseInt(account.mt5Account)]
    //     });

    //     if (masterDetailsResponse.data.masterAccountsData && masterDetailsResponse.data.masterAccountsData.length > 0) {
    //         const masterData = masterDetailsResponse.data.masterAccountsData[0];
    //         const activeCopiers = masterData.copiers.filter(copier => copier.status === 'active');

    //         if (activeCopiers.length > 0) {
    //             return res.status(400).json({
    //                 success: false,
    //                 message: `Cannot delete master with ${activeCopiers.length} active copiers. Please ensure all copiers disconnect first.`
    //             });
    //         }
    //     }
    // } catch (error) {
    //     console.warn('Could not check copiers status:', error.message);
    //     // Continue with deletion even if we can't check copiers
    // }

    // Delete from external API
    try {
      const formData = new FormData();
      formData.append("masterccount", account.mt5Account.toString());

      const deleteResponse = await axios.post(
        `${process.env.COPY_API_URL}/api/deleteMasterAccount`,
        formData,
        {
          headers: {
            "Content-Type": "multipart/form-data",
          },
        }
      );

      console.log("Delete API Response:", deleteResponse.data);

      if (deleteResponse.data.error) {
        return res.status(400).json({
          success: false,
          message: "Failed to delete master account from external API",
        });
      }
    } catch (apiError) {
      console.error(
        "External API delete error:",
        apiError.response?.data || apiError.message
      );
      return res.status(500).json({
        success: false,
        message:
          "Error deleting master account from external API: " +
          (apiError.response?.data?.message || apiError.message),
      });
    }

    // If external API deletion was successful, update local database
    try {
      // Find and update Copy record
      const copyRecord = await Copy.findOne({
        accounts: account._id,
        copyType: "Master",
        status: "accepted",
      });

      if (copyRecord) {
        // Remove the account from the Copy record or set status to inactive
        if (copyRecord.accounts.length === 1) {
          // If this is the only account, set status to inactive
          copyRecord.status = "inactive";
        } else {
          // If there are multiple accounts, remove this one
          copyRecord.accounts = copyRecord.accounts.filter(
            (acc) => !acc.equals(account._id)
          );
        }
        await copyRecord.save();
      }
    } catch (dbError) {
      console.error("Database update error after API deletion:", dbError);
      // Log the error but don't fail the request since external deletion succeeded
      console.warn(
        "Master deleted from external API but local database update failed"
      );
    }

    res.status(200).json({
      success: true,
      message: "Master account deleted successfully",
    });
  } catch (error) {
    console.error("Delete master error:", error);
    res.status(500).json({
      success: false,
      message: "Server error while deleting master",
    });
  }
};

// Helper function to check if master exists
async function checkIfMasterExists(mt5Account) {
  try {
    const response = await axios.post(
      `${process.env.COPY_API_URL}/api/getAllMasterAndLinkedAccountsByManagerIndex`,
      {
        Manager_Index: parseInt(process.env.Manager_Index) || 1,
        accounts: [parseInt(mt5Account)],
      }
    );

    console.log("Check master exists response2:", response.data);

    const copyManagerId = response.data?.copyManagerId;
    const mastersData = response.data?.data?.mastersAndLinkedAccounts || [];

    // Check if the account exists as a master
    const existingMaster = mastersData.find(
      (master) => master.masterAccount.login === parseInt(mt5Account)
    );

    return {
      exists: !!existingMaster,
      copyManagerId,
      masterData: existingMaster,
    };
  } catch (error) {
    // Even if API call fails, check if copyManagerId is in error response
    const copyManagerId = error.response?.data?.copyManagerId;
    return {
      exists: false,
      copyManagerId,
      masterData: null,
    };
  }
}

// Helper function to update existing master
async function updateExistingMaster(req, res, account, masterData) {
  try {
    const {
      nickname,
      commission,
      minimumInvestment,
      publicChatLink,
      strategyDescription,
    } = masterData;

    console.log("Updating existing master with data:", masterData);
    // Call API3 to update commission and details
    const api3Response = await axios.post(
      `${process.env.COPY_API_URL}/api/updateMasterCommission`,
      {
        masterAccount: parseInt(account.mt5Account),
        commission: commission,
        nickname: nickname,
        min_invest: minimumInvestment,
        description: strategyDescription || "",
        chat_link: publicChatLink || "",
      }
    );

    console.log("API 3 Response:", api3Response.data);

    if (api3Response.data.success) {
      return res.status(200).json({
        success: true,
        message: "Master updated successfully",
        data: {
          mt5Account: account.mt5Account,
          nickname,
          commission,
          minimumInvestment,
          publicChatLink: publicChatLink || "",
          strategyDescription: strategyDescription || "",
        },
      });
    } else {
      return res.status(400).json({
        success: false,
        message: "Failed to update master commission on external API",
      });
    }
  } catch (apiError) {
    console.error("API 3 Error:", apiError.response?.data);
    return res.status(500).json({
      success: false,
      message:
        apiError.response?.data?.message ||
        "Error updating master commission on external API",
    });
  }
}

// Helper function to create new master
async function createNewMaster(req, res, account, masterData) {
  const {
    nickname,
    commission,
    minimumInvestment,
    publicChatLink,
    strategyDescription,
  } = masterData;

  try {
    // Step 1: Get copy manager ID
    const checkResult = await checkIfMasterExists(account.mt5Account);
    const copyManagerId = checkResult.copyManagerId;

    if (!copyManagerId) {
      return res.status(400).json({
        success: false,
        message: "Failed to get copy manager ID from external API",
      });
    }

    console.log("Got copyManagerId:", copyManagerId);

    // Step 2: Add master account
    const formData = new FormData();
    formData.append("userId", copyManagerId.toString());
    formData.append("mt5Account", account.mt5Account.toString());

    const api2Response = await axios.post(
      `${process.env.COPY_API_URL}/api/addMasterAccount`,
      formData,
      {
        headers: {
          "Content-Type": "multipart/form-data",
        },
      }
    );

    console.log("API 2 Response:", api2Response.data);
    console.log("API 2 Status:", api2Response.status);

    if (api2Response.data.error) {
      return res.status(400).json({
        success: false,
        message: "Failed to add master account on external API",
      });
    }

    // Step 3: Update master commission
    const api3Response = await axios.post(
      `${process.env.COPY_API_URL}/api/updateMasterCommission`,
      {
        masterAccount: parseInt(account.mt5Account),
        commission: commission,
        nickname: nickname,
        min_invest: minimumInvestment,
        description: strategyDescription || "",
        chat_link: publicChatLink || "",
      }
    );

    console.log("API 3 Response:", api3Response.data);

    if (!api3Response.data.success) {
      return res.status(400).json({
        success: false,
        message: "Failed to update master commission on external API",
      });
    }

    // All APIs successful, now create in database
    // First, find or create Copy record
    let copyRecord = await Copy.findOne({
      user: req.user.id,
      accounts: account._id,
      copyType: "Master",
    });

    if (!copyRecord) {
      copyRecord = await Copy.create({
        user: req.user.id,
        accounts: [account._id],
        copyType: "Master",
        status: "accepted",
      });
    }

    // All APIs successful, return success response
    res.status(201).json({
      success: true,
      message: "Master created successfully",
      data: {
        mt5Account: account.mt5Account,
        nickname,
        commission,
        minimumInvestment,
        publicChatLink: publicChatLink || "",
        strategyDescription: strategyDescription || "",
        copyManagerId: copyManagerId,
      },
    });
  } catch (apiError) {
    console.error("External API Error:", apiError);

    // Check if we can still get copyManagerId from error response
    const copyManagerId = apiError.response?.data?.copyManagerId;

    if (copyManagerId) {
      console.log("Got copyManagerId from error response:", copyManagerId);

      try {
        // Continue with API 2 and 3 using the copyManagerId from error response
        const formData = new FormData();
        formData.append("userId", copyManagerId.toString());
        formData.append("mt5Account", account.mt5Account.toString());

        const api2Response = await axios.post(
          `${process.env.COPY_API_URL}/api/addMasterAccount`,
          formData,
          {
            headers: {
              "Content-Type": "multipart/form-data",
            },
          }
        );

        console.log("Retry API 2 Response:", api2Response.data);

        if (api2Response.data.error) {
          return res.status(400).json({
            success: false,
            message: "Failed to add master account on external API",
          });
        }

        // API 3: Update master commission
        const api3Response = await axios.post(
          `${process.env.COPY_API_URL}/api/updateMasterCommission`,
          {
            masterAccount: parseInt(account.mt5Account),
            commission: commission,
            nickname: nickname,
            min_invest: minimumInvestment,
            description: strategyDescription || "",
            chat_link: publicChatLink || "",
          }
        );

        if (!api3Response.data.success) {
          return res.status(400).json({
            success: false,
            message: "Failed to update master commission on external API",
          });
        }

        res.status(201).json({
          success: true,
          message: "Master created successfully",
          data: {
            mt5Account: account.mt5Account,
            nickname,
            commission,
            minimumInvestment,
            publicChatLink: publicChatLink || "",
            strategyDescription: strategyDescription || "",
            copyManagerId: copyManagerId,
          },
        });
      } catch (secondError) {
        console.error("Error in secondary flow:", secondError);
        return res.status(500).json({
          success: false,
          message: "Error in secondary processing: " + secondError.message,
        });
      }
    } else {
      // No copyManagerId available, return error
      return res.status(500).json({
        success: false,
        message:
          "Error communicating with external APIs and no copyManagerId available: " +
          (apiError.response?.data?.message || apiError.message),
      });
    }
  }
}

// @desc    Get master copiers details
// @route   GET /api/copy/masters/:id/copiers
// @access  Private
// exports.getMasterCopiers = async (req, res) => {
//     try {
//         const master = await Master.findOne({
//             _id: req.params.id,
//             user: req.user.id
//         })
//             .populate('copiers.copierUserId', 'firstname lastname')
//             .populate('copiers.copierAccountId', 'accountNumber balance');

//         if (!master) {
//             return res.status(404).json({
//                 success: false,
//                 message: 'Master not found'
//             });
//         }

//         res.status(200).json({
//             success: true,
//             data: master.copiers
//         });
//     } catch (error) {
//         console.error('Get master copiers error:', error);
//         res.status(500).json({
//             success: false,
//             message: 'Server error while fetching master copiers'
//         });
//     }
// };

// @desc    Get all masters for rating page (public)
// @route   GET /api/copy/masters/public
// @access  Private
// exports.getPublicMasters = async (req, res) => {
//     try {
//         const { page = 1, limit = 10, search } = req.query;

//         let query = { isActive: true };

//         // Add search functionality
//         if (search) {
//             query.$or = [
//                 { nickname: { $regex: search, $options: 'i' } },
//                 { strategyDescription: { $regex: search, $options: 'i' } }
//             ];
//         }

//         const masters = await Master.find(query)
//             .populate('userDetails', 'firstname lastname')
//             .populate('accountDetails', 'accountNumber balance')
//             .select('-copiers') // Don't include copiers details in public view
//             .sort({ totalProfit: -1, totalCopiers: -1 })
//             .limit(limit * 1)
//             .skip((page - 1) * limit);

//         const total = await Master.countDocuments(query);

//         res.status(200).json({
//             success: true,
//             count: masters.length,
//             total,
//             page: parseInt(page),
//             pages: Math.ceil(total / limit),
//             data: masters
//         });
//     } catch (error) {
//         console.error('Get public masters error:', error);
//         res.status(500).json({
//             success: false,
//             message: 'Server error while fetching public masters'
//         });
//     }
// };

// @desc    Get master accounts
// @route   GET /api/copy/masters-accounts
// @access  Private
// exports.getMasterAccounts = async (req, res) => {
//     try {
//         const userId = req.user._id;

//         // First, find all Copy records where user is the logged-in user and copyType is 'Master'
//         const masterCopyRecords = await Copy.find({
//             user: userId,
//             copyType: 'Master',
//             status: "accepted"
//         }).select('accounts');

//         if (!masterCopyRecords || masterCopyRecords.length === 0) {
//             return res.status(200).json({
//                 success: true,
//                 data: []
//             });
//         }

//         // Extract all account IDs from the copy records
//         const accountIds = [];
//         masterCopyRecords.forEach(record => {
//             accountIds.push(...record.accounts);
//         });

//         // Remove duplicates
//         const uniqueAccountIds = [...new Set(accountIds.map(id => id.toString()))];

//         // Fetch account details for these account IDs
//         const accounts = await Account.find({
//             _id: { $in: uniqueAccountIds },
//             status: true // Only active accounts
//         }).select('_id mt5Account balance accountType name leverage groupName equity');

//         res.status(200).json({
//             success: true,
//             data: accounts
//         });
//     } catch (error) {
//         console.error('Error fetching master accounts:', error);
//         res.status(500).json({
//             success: false,
//             message: 'Error fetching master accounts',
//             error: error.message
//         });
//     }
// };

// @desc    Get all accounts
// @route   GET /api/copy-trade/masters/accounts
// @access  Private
exports.getAllAccounts = async (req, res) => {
  try {
    console.log("Fetching all accounts for user:", req.user);
    let accounts;

    if (req.user.role === "admin") {
      // Admin can see all accounts
      accounts = await Account.find({})
        .select("mt5Account name createdAt user")
        .sort({ createdAt: -1 });
    } else {
      // Non-admins see only their own accounts
      accounts = await Account.find({ user: req.user.id })
        .select("mt5Account name createdAt")
        .sort({ createdAt: -1 });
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
