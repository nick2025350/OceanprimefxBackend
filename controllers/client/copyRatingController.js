// Backend/controllers/copyRatingController.js
const axios = require("axios");
const config = require("../../config/config");
require("dotenv").config();

// Helper function to calculate risk score based on gain and profit
const calculateRiskScore = (gain, profit) => {
  if (gain <= 10) return 1;
  if (gain <= 30) return 2;
  if (gain <= 60) return 3;
  if (gain <= 100) return 4;
  return 5;
};

// Helper function to determine expertise level
const getExpertiseLevel = (gain, copierCount, profit) => {
  if (gain > 100 && copierCount > 100) return "legend";
  if (gain > 50 && copierCount > 50) return "expert";
  if (gain > 80) return "vertical_take_off";
  if (gain > 20 && copierCount < 20) return "young_talent";
  return "new_comers";
};

// Helper function to get avatar based on name
const getAvatar = (name) => {
  const avatars = ["👨‍💼", "👩‍💼", "🧑‍💻", "👨‍🔬", "👩‍🔬", "🧑‍🚀", "👨‍🎨", "👩‍🎨"];
  return avatars[name.length % avatars.length];
};

// Get all master traders
exports.getAllMasters = async (req, res) => {
  try {
    const response = await axios.post(
      `${process.env.COPY_API_URL}/api/getAllMasterByManagerIndex`,
      {
        Manager_Index: parseInt(process.env.Manager_Index),
      }
    );

    if (response.data.error) {
      return res.status(400).json({
        success: false,
        message: "Failed to fetch master traders",
      });
    }

    // Transform API data to match frontend structure
    const transformedMasters = response.data.masterAccounts
      .map((master) => {
        const riskScore = calculateRiskScore(master.gain, master.profit);
        const expertise = getExpertiseLevel(
          master.gain,
          master.copierCount,
          master.profit
        );

        return {
          id: master.login.toString(),
          name: master.name,
          avatar: getAvatar(master.name),
          expertise: expertise,
          riskScore: riskScore,
          growth: `${master.gain.toFixed(2)}%`,
          profitLoss: Math.round(master.profit),
          copiers: master.copierCount,
          fees: master.commission === 0 ? "FREE" : `${master.commission}%`,
          capital: master.balance > 0 ? master.balance.toLocaleString() : "0",
          minInvestment: master.min_invest || 100,
          activeSince: new Date(master.created_at).toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
          }),
        };
      })
      .sort((a, b) => b.createdAt - a.createdAt);

    res.status(200).json({
      success: true,
      data: transformedMasters,
      totalCount: response.data.noOfMaster,
    });
  } catch (error) {
    console.error("Error fetching masters:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

// Get master details
exports.getMasterDetails = async (req, res) => {
  try {
    const { masterId } = req.params;

    const response = await axios.get(
      `${process.env.COPY_API_URL}/api/getMasterDetailsByAccount`,
      {
        params: {
          MT5Account: masterId,
        },
      }
    );

    if (!response.data.success) {
      return res.status(400).json({
        success: false,
        message: "Failed to fetch master details",
      });
    }

    const masterData = response.data.data;
    const riskScore = calculateRiskScore(
      masterData.stats.all.gain,
      masterData.stats.all.profit
    );
    const expertise = getExpertiseLevel(
      masterData.stats.all.gain,
      masterData.stats.all.copierCount,
      masterData.stats.all.profit
    );

    // Transform API data to match frontend structure
    const transformedMaster = {
      id: masterData.login.toString(),
      name: masterData.name,
      avatar: getAvatar(masterData.name),
      expertise: expertise,
      riskScore: riskScore,
      growth: `${masterData.stats.all.gain.toFixed(2)}%`,
      profitLoss: Math.round(masterData.stats.all.profit),
      copiers: masterData.stats.all.copierCount,
      fees: masterData.commission === 0 ? "FREE" : `${masterData.commission}%`,
      capital:
        masterData.balance > 0 ? masterData.balance.toLocaleString() : "0",
      minInvestment: masterData.min_invest || 100,
      activeSince: new Date(masterData.created_at).toLocaleDateString("en-US", {
        month: "short",
        year: "numeric",
      }),
      description: masterData.description || "No description available",
      telegramLink: masterData.chat_link || null,

      // Performance data for different periods
      performance: {
        profit: `${masterData.stats.all.gain.toFixed(2)}%`,
        copier: masterData.stats.all.copierCount,
        profitAndLoss: Math.round(masterData.stats.all.profit).toLocaleString(),
      },

      // Account details
      accountDetails: {
        unrealizedProfit: Math.round(masterData.floating_profit || 0),
        accountBalance: Math.round(masterData.balance || 0).toLocaleString(),
        masterTraderBonus: "0", // Not provided in API
        lever: "100", // Default leverage, not provided in API
      },

      // Risk management (dummy data since not provided in API)
      riskManagement: {
        maxUnrealizedLoss: 5000,
        maxLossDuration: "7 days",
      },

      // Activity data for chart (dummy data - you may need another API for this)
      activityData: {
        "1W": generateDummyActivityData(7),
        "1M": generateDummyActivityData(30),
        "3M": generateDummyActivityData(90),
        "6M": generateDummyActivityData(180),
        ALL: generateDummyActivityData(365),
      },

      // Trades (dummy data - you may need another API for this)
      trades: [
        {
          id: "T001",
          symbol: "EURUSD",
          type: "buy",
          openTime: new Date().toISOString(),
          closeTime: new Date().toISOString(),
          duration: "2h 15m",
          profit: Math.random() * 200 - 100,
        },
      ],

      // Stats for different periods
      stats: {
        weekly: masterData.stats.weekly,
        monthly: masterData.stats.monthly,
        threeMonths: masterData.stats.three_months,
        sixMonths: masterData.stats.six_months,
        all: masterData.stats.all,
      },
    };

    res.status(200).json({
      success: true,
      data: transformedMaster,
    });
  } catch (error) {
    console.error("Error fetching master details:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

// Helper function to generate dummy activity data for chart
function generateDummyActivityData(days) {
  const data = [];
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  for (let i = 0; i < days; i++) {
    const date = new Date(startDate);
    date.setDate(startDate.getDate() + i);

    data.push({
      date: date.toISOString().split("T")[0],
      value: Math.random() * 1000 + 500,
      profit: Math.random() * 200 - 100,
    });
  }

  return data;
}

// Setup copying
exports.setupCopying = async (req, res) => {
  try {
    const { masterAccount, copierAccount, minInvestment } = req.body;

    // Validate required fields
    if (!masterAccount || !copierAccount || !minInvestment) {
      return res.status(400).json({
        success: false,
        message:
          "Master account, copier account, and minimum investment are required",
      });
    }

    // Prepare form data for external API
    const formData = new FormData();
    formData.append("userId", process.env.User_Id);
    formData.append("mt5Account", copierAccount);
    formData.append("masterAccount", masterAccount);
    formData.append("min_invest", minInvestment.toString());

    // Call external API to setup copying
    const response = await axios.post(
      `${process.env.COPY_API_URL}/api/addAccountToMasterByCheckingBalance`,
      formData,
      {
        headers: {
          "Content-Type": "multipart/form-data",
        },
      }
    );

    // Check if external API returned error
    if (response.data.error) {
      return res.status(400).json({
        success: false,
        message: response.data.message || "Failed to setup copying",
      });
    }

    res.status(200).json({
      success: true,
      message: response.data.message || "Successfully set up copying",
    });
  } catch (error) {
    console.error("Error setting up copying:", error);

    // Handle external API errors
    if (error.response && error.response.data) {
      return res.status(400).json({
        success: false,
        message: error.response.data.message || "Failed to setup copying",
      });
    }

    res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};
