// Backend/controllers/admin/adminTransactionController.js
const axios = require("axios");
require("dotenv").config();

// Get all transactions (deposits, withdrawals, transfers)
exports.getAllTransactions = async (req, res) => {
  try {
    // Get the authorization token from the request
    const authToken = req.cookies.auth_token_admin;

    if (!authToken) {
      console.error("❌ No authorization token provided");
      return res.status(401).json({
        success: false,
        message: "Authorization token required",
      });
    }

    // Set up API configuration
    const apiConfig = {
      headers: {
        Authorization: authToken,
      },
    };

    // Base URL for API requests - use SERVER_URL from env or construct it
    const baseUrl =
      process.env.SERVER_URL || `http://localhost:${process.env.PORT || 5000}`;

    console.log("🌐 Using base URL:", baseUrl);

    // Fetch data from all three endpoints in parallel with error handling
    const [depositsResponse, withdrawalsResponse, transfersResponse] =
      await Promise.all([
        axios.get(`${baseUrl}/api/admindeposits`, apiConfig).catch((err) => {
          console.error("❌ Deposits fetch error:", err.message);
          return { data: { data: [] } };
        }),
        axios.get(`${baseUrl}/api/adminwithdrawals`, apiConfig).catch((err) => {
          console.error("❌ Withdrawals fetch error:", err.message);
          return { data: [] };
        }),
        axios.get(`${baseUrl}/api/transfers`, apiConfig).catch((err) => {
          console.error("❌ Transfers fetch error:", err.message);
          return { data: { data: [] } };
        }),
      ]);

    // Extract data from responses with safe access
    const depositsData = depositsResponse?.data?.data || [];
    const withdrawalsData = Array.isArray(withdrawalsResponse?.data)
      ? withdrawalsResponse.data
      : withdrawalsResponse?.data?.data || [];
    const transfersData = transfersResponse?.data?.data || [];

    console.log("📈 Data fetched successfully:", {
      deposits: depositsData.length,
      withdrawals: withdrawalsData.length,
      transfers: transfersData.length,
      total:
        depositsData.length + withdrawalsData.length + transfersData.length,
    });

    // Format deposits
    const formattedDeposits = depositsData
      .map((deposit) => {
        try {
          return {
            id: deposit._id,
            user: {
              name:
                deposit.user?.name ||
                `${deposit.user?.firstname || ""} ${
                  deposit.user?.lastname || ""
                }`.trim() ||
                "Unknown User",
              email: deposit.user?.email || "N/A",
            },
            accountNumber: deposit.accountNumber || "N/A",
            amount: Number(deposit.amount) || 0,
            paymentMethod: deposit.paymentMethod || "N/A",
            type: "Deposit",
            planType: deposit.planType || "N/A",
            requestedOn:
              deposit.requestedOn ||
              deposit.createdAt ||
              new Date().toISOString(),
            completedOn: deposit.approvedOn || deposit.rejectedOn || null,
            status: deposit.status || "Pending",
            remarks: deposit.remarks || "",
            bonus: Number(deposit.bonus) || 0,
          };
        } catch (error) {
          console.error("Error formatting deposit:", error);
          return null;
        }
      })
      .filter(Boolean); // Remove any null entries

    // Format withdrawals
    const formattedWithdrawals = withdrawalsData
      .map((withdrawal) => {
        try {
          return {
            id: withdrawal._id,
            user: {
              name:
                withdrawal.user?.name ||
                `${withdrawal.user?.firstname || ""} ${
                  withdrawal.user?.lastname || ""
                }`.trim() ||
                "Unknown User",
              email: withdrawal.user?.email || "N/A",
            },
            accountNumber: withdrawal.accountNumber || "N/A",
            amount: Number(withdrawal.amount) || 0,
            paymentMethod: withdrawal.paymentMethod || "N/A",
            type: "Withdrawal",
            planType: withdrawal.accountType || "N/A",
            requestedOn:
              withdrawal.requestedDate ||
              withdrawal.createdAt ||
              new Date().toISOString(),
            completedOn:
              withdrawal.approvedDate || withdrawal.rejectedDate || null,
            status: withdrawal.status || "Pending",
            remarks: withdrawal.remarks || "",
            bankDetails: withdrawal.bankDetails || {},
          };
        } catch (error) {
          console.error("Error formatting withdrawal:", error);
          return null;
        }
      })
      .filter(Boolean);

    // Format transfers
    const formattedTransfers = transfersData
      .map((transfer) => {
        try {
          // Get user name safely
          let userName = "Unknown User";
          if (transfer.user) {
            if (transfer.user.name) {
              userName = transfer.user.name;
            } else if (transfer.user.firstname || transfer.user.lastname) {
              userName = `${transfer.user.firstname || ""} ${
                transfer.user.lastname || ""
              }`.trim();
            }
          }

          // Safe access to account data
          const fromAccountNumber = transfer.fromAccount?.mt5Account || "N/A";
          const toAccountNumber = transfer.toAccount?.mt5Account || "N/A";
          const fromAccountType =
            transfer.fromAccount?.accountType || "Unknown";
          const toAccountType = transfer.toAccount?.accountType || "Unknown";

          return {
            id: transfer._id,
            user: {
              name: userName,
              email: transfer.user?.email || "N/A",
            },
            fromAccount: {
              accountNumber: fromAccountNumber,
              planType: fromAccountType,
            },
            toAccount: {
              accountNumber: toAccountNumber,
              planType: toAccountType,
            },
            accountNumber: `${fromAccountNumber} → ${toAccountNumber}`,
            amount: Number(transfer.amount) || 0,
            paymentMethod: "Internal Transfer",
            type: "Transfer",
            planType: `${fromAccountType} → ${toAccountType}`,
            requestedOn: transfer.createdAt || new Date().toISOString(),
            completedOn: transfer.updatedAt || null,
            status: transfer.status || "Completed",
          };
        } catch (error) {
          console.error("Error formatting transfer:", error);
          return null;
        }
      })
      .filter(Boolean);

    // Combine all transactions
    const allTransactions = [
      ...formattedDeposits,
      ...formattedWithdrawals,
      ...formattedTransfers,
    ]
      // Sort by requestedOn date (most recent first)
      .sort((a, b) => {
        const dateA = new Date(a.requestedOn);
        const dateB = new Date(b.requestedOn);
        return dateB - dateA;
      });

    console.log(
      "✅ Successfully formatted and combined transactions:",
      allTransactions.length,
    );

    res.json({
      success: true,
      count: allTransactions.length,
      data: allTransactions,
    });
  } catch (error) {
    console.error("❌ Error fetching transactions:", error);
    console.error("Stack trace:", error.stack);

    res.status(500).json({
      success: false,
      message: "Failed to fetch transactions",
      error:
        process.env.NODE_ENV === "development"
          ? error.message
          : "Internal server error",
    });
  }
};
