// Backend/controllers/client/statementController.js
const Account = require("../../models/client/Account");
const Deposit = require("../../models/Deposit");
const Withdrawal = require("../../models/Withdrawal");
const Transfer = require("../../models/client/Transfer");
const User = require("../../models/User");
const mongoose = require("mongoose");

/**
 * Get account statement for a specific period
 * @route GET /api/client/statement/account/:accountId
 */
const getAccountStatement = async (req, res) => {
  try {
    const userId = req.user.id;
    const { accountId } = req.params;
    const { startDate, endDate } = req.query;

    // Validate account ownership
    const account = await Account.findOne({
      _id: accountId,
      user: userId,
    }).populate("user", "firstname lastname email");

    if (!account) {
      return res.status(404).json({
        success: false,
        message: "Account not found or unauthorized",
      });
    }

    // Parse dates
    const start = startDate
      ? new Date(startDate)
      : new Date(new Date().setDate(1)); // First day of current month
    const end = endDate ? new Date(endDate) : new Date(); // Today

    // Get opening balance (balance at start date)
    const openingBalance = account.balance; // Simplified - would need historical data

    // Get all transactions in period
    const deposits = await Deposit.find({
      account: accountId,
      status: "Approved",
      approvedDate: { $gte: start, $lte: end },
    })
      .select("amount approvedDate paymentType transactionId")
      .sort({ approvedDate: 1 });

    const withdrawals = await Withdrawal.find({
      account: accountId,
      status: "Approved",
      approvedDate: { $gte: start, $lte: end },
    })
      .select("amount approvedDate paymentMethod")
      .sort({ approvedDate: 1 });

    const transfersOut = await Transfer.find({
      fromAccount: accountId,
      status: "Completed",
      createdAt: { $gte: start, $lte: end },
    })
      .populate("toAccount", "mt5Account")
      .select("amount createdAt")
      .sort({ createdAt: 1 });

    const transfersIn = await Transfer.find({
      toAccount: accountId,
      status: "Completed",
      createdAt: { $gte: start, $lte: end },
    })
      .populate("fromAccount", "mt5Account")
      .select("amount createdAt")
      .sort({ createdAt: 1 });

    // Calculate totals
    const totalDeposits = deposits.reduce((sum, d) => sum + d.amount, 0);
    const totalWithdrawals = withdrawals.reduce((sum, w) => sum + w.amount, 0);
    const totalTransfersOut = transfersOut.reduce(
      (sum, t) => sum + t.amount,
      0
    );
    const totalTransfersIn = transfersIn.reduce((sum, t) => sum + t.amount, 0);

    // Calculate closing balance
    const closingBalance =
      openingBalance +
      totalDeposits -
      totalWithdrawals -
      totalTransfersOut +
      totalTransfersIn;

    // Format transactions chronologically
    const transactions = [
      ...deposits.map((d) => ({
        date: d.approvedDate,
        type: "Deposit",
        description: `${d.paymentType} Deposit`,
        reference: d.transactionId || d._id,
        debit: 0,
        credit: d.amount,
        balance: 0, // Will calculate running balance below
      })),
      ...withdrawals.map((w) => ({
        date: w.approvedDate,
        type: "Withdrawal",
        description: `${w.paymentMethod} Withdrawal`,
        reference: w._id,
        debit: w.amount,
        credit: 0,
        balance: 0,
      })),
      ...transfersOut.map((t) => ({
        date: t.createdAt,
        type: "Transfer Out",
        description: `Transfer to ${t.toAccount?.mt5Account || "Account"}`,
        reference: t._id,
        debit: t.amount,
        credit: 0,
        balance: 0,
      })),
      ...transfersIn.map((t) => ({
        date: t.createdAt,
        type: "Transfer In",
        description: `Transfer from ${t.fromAccount?.mt5Account || "Account"}`,
        reference: t._id,
        debit: 0,
        credit: t.amount,
        balance: 0,
      })),
    ].sort((a, b) => new Date(a.date) - new Date(b.date));

    // Calculate running balance
    let runningBalance = openingBalance;
    transactions.forEach((tx) => {
      runningBalance = runningBalance + tx.credit - tx.debit;
      tx.balance = runningBalance;
    });

    res.status(200).json({
      success: true,
      data: {
        account: {
          mt5Account: account.mt5Account,
          accountType: account.accountType,
          name: account.name,
          leverage: account.leverage,
          platform: account.platform,
        },
        period: {
          startDate: start.toISOString(),
          endDate: end.toISOString(),
        },
        summary: {
          openingBalance: openingBalance.toFixed(2),
          closingBalance: closingBalance.toFixed(2),
          totalDeposits: totalDeposits.toFixed(2),
          totalWithdrawals: totalWithdrawals.toFixed(2),
          totalTransfersIn: totalTransfersIn.toFixed(2),
          totalTransfersOut: totalTransfersOut.toFixed(2),
          netChange: (closingBalance - openingBalance).toFixed(2),
          transactionCount: transactions.length,
        },
        transactions: transactions.map((tx) => ({
          ...tx,
          date: tx.date.toISOString(),
          debit: tx.debit.toFixed(2),
          credit: tx.credit.toFixed(2),
          balance: tx.balance.toFixed(2),
        })),
      },
    });
  } catch (error) {
    console.error("Account statement error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to generate account statement",
      error: error.message,
    });
  }
};

/**
 * Get consolidated statement for all user accounts
 * @route GET /api/client/statement/consolidated
 */
const getConsolidatedStatement = async (req, res) => {
  try {
    const userId = req.user.id;
    const { startDate, endDate } = req.query;

    const start = startDate
      ? new Date(startDate)
      : new Date(new Date().setDate(1));
    const end = endDate ? new Date(endDate) : new Date();

    // Get all user accounts
    const accounts = await Account.find({ user: userId }).select(
      "mt5Account balance equity accountType"
    );

    const accountIds = accounts.map((acc) => acc._id);

    // Get all transactions across all accounts
    const [deposits, withdrawals, transfers] = await Promise.all([
      Deposit.find({
        account: { $in: accountIds },
        status: "Approved",
        approvedDate: { $gte: start, $lte: end },
      }).populate("account", "mt5Account"),

      Withdrawal.find({
        account: { $in: accountIds },
        status: "Approved",
        approvedDate: { $gte: start, $lte: end },
      }).populate("account", "mt5Account"),

      Transfer.find({
        $or: [
          { fromAccount: { $in: accountIds } },
          { toAccount: { $in: accountIds } },
        ],
        status: "Completed",
        createdAt: { $gte: start, $lte: end },
      }).populate(["fromAccount", "toAccount"], "mt5Account"),
    ]);

    // Calculate totals
    const totalDeposits = deposits.reduce((sum, d) => sum + d.amount, 0);
    const totalWithdrawals = withdrawals.reduce((sum, w) => sum + w.amount, 0);
    const currentBalance = accounts.reduce(
      (sum, acc) => sum + (acc.balance || 0),
      0
    );
    const currentEquity = accounts.reduce(
      (sum, acc) => sum + (acc.equity || 0),
      0
    );

    // Account-wise breakdown
    const accountBreakdown = accounts.map((acc) => {
      const accDeposits = deposits.filter(
        (d) => d.account._id.toString() === acc._id.toString()
      );
      const accWithdrawals = withdrawals.filter(
        (w) => w.account._id.toString() === acc._id.toString()
      );

      return {
        mt5Account: acc.mt5Account,
        accountType: acc.accountType,
        currentBalance: acc.balance.toFixed(2),
        currentEquity: acc.equity.toFixed(2),
        totalDeposits: accDeposits
          .reduce((sum, d) => sum + d.amount, 0)
          .toFixed(2),
        totalWithdrawals: accWithdrawals
          .reduce((sum, w) => sum + w.amount, 0)
          .toFixed(2),
        transactionCount: accDeposits.length + accWithdrawals.length,
      };
    });

    res.status(200).json({
      success: true,
      data: {
        period: {
          startDate: start.toISOString(),
          endDate: end.toISOString(),
        },
        summary: {
          totalAccounts: accounts.length,
          currentBalance: currentBalance.toFixed(2),
          currentEquity: currentEquity.toFixed(2),
          totalValue: (currentBalance + currentEquity).toFixed(2),
          totalDeposits: totalDeposits.toFixed(2),
          totalWithdrawals: totalWithdrawals.toFixed(2),
          netFlow: (totalDeposits - totalWithdrawals).toFixed(2),
          totalTransactions:
            deposits.length + withdrawals.length + transfers.length,
        },
        accountBreakdown,
        recentTransactions: [
          ...deposits.slice(-10).map((d) => ({
            date: d.approvedDate,
            type: "Deposit",
            account: d.account?.mt5Account,
            amount: d.amount.toFixed(2),
          })),
          ...withdrawals.slice(-10).map((w) => ({
            date: w.approvedDate,
            type: "Withdrawal",
            account: w.account?.mt5Account,
            amount: w.amount.toFixed(2),
          })),
        ]
          .sort((a, b) => new Date(b.date) - new Date(a.date))
          .slice(0, 10),
      },
    });
  } catch (error) {
    console.error("Consolidated statement error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to generate consolidated statement",
      error: error.message,
    });
  }
};

/**
 * Get monthly summary report
 * @route GET /api/client/statement/monthly-summary
 */
const getMonthlySummary = async (req, res) => {
  try {
    const userId = req.user.id;
    const { year, month } = req.query;

    const targetYear = year ? parseInt(year) : new Date().getFullYear();
    const targetMonth = month ? parseInt(month) : new Date().getMonth() + 1;

    // Calculate date range for the month
    const startDate = new Date(targetYear, targetMonth - 1, 1);
    const endDate = new Date(targetYear, targetMonth, 0, 23, 59, 59);

    // Get user accounts
    const accounts = await Account.find({ user: userId });
    const accountIds = accounts.map((acc) => acc._id);

    // Aggregate data for the month
    const [depositStats, withdrawalStats, transferStats] = await Promise.all([
      Deposit.aggregate([
        {
          $match: {
            account: { $in: accountIds },
            status: "Approved",
            approvedDate: { $gte: startDate, $lte: endDate },
          },
        },
        {
          $group: {
            _id: null,
            totalAmount: { $sum: "$amount" },
            count: { $sum: 1 },
            avgAmount: { $avg: "$amount" },
          },
        },
      ]),

      Withdrawal.aggregate([
        {
          $match: {
            account: { $in: accountIds },
            status: "Approved",
            approvedDate: { $gte: startDate, $lte: endDate },
          },
        },
        {
          $group: {
            _id: null,
            totalAmount: { $sum: "$amount" },
            count: { $sum: 1 },
            avgAmount: { $avg: "$amount" },
          },
        },
      ]),

      Transfer.aggregate([
        {
          $match: {
            $or: [
              { fromAccount: { $in: accountIds } },
              { toAccount: { $in: accountIds } },
            ],
            status: "Completed",
            createdAt: { $gte: startDate, $lte: endDate },
          },
        },
        {
          $group: {
            _id: null,
            totalAmount: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const deposits = depositStats[0] || {
      totalAmount: 0,
      count: 0,
      avgAmount: 0,
    };
    const withdrawals = withdrawalStats[0] || {
      totalAmount: 0,
      count: 0,
      avgAmount: 0,
    };
    const transfers = transferStats[0] || { totalAmount: 0, count: 0 };

    // Get month-over-month comparison
    const prevMonthStart = new Date(targetYear, targetMonth - 2, 1);
    const prevMonthEnd = new Date(targetYear, targetMonth - 1, 0, 23, 59, 59);

    const prevMonthDeposits = await Deposit.aggregate([
      {
        $match: {
          account: { $in: accountIds },
          status: "Approved",
          approvedDate: { $gte: prevMonthStart, $lte: prevMonthEnd },
        },
      },
      {
        $group: {
          _id: null,
          totalAmount: { $sum: "$amount" },
        },
      },
    ]);

    const prevMonthDepositTotal = prevMonthDeposits[0]?.totalAmount || 0;
    const depositGrowth =
      prevMonthDepositTotal > 0
        ? (
            ((deposits.totalAmount - prevMonthDepositTotal) /
              prevMonthDepositTotal) *
            100
          ).toFixed(2)
        : 0;

    res.status(200).json({
      success: true,
      data: {
        period: {
          year: targetYear,
          month: targetMonth,
          monthName: new Date(targetYear, targetMonth - 1).toLocaleString(
            "en-US",
            { month: "long" }
          ),
          startDate: startDate.toISOString(),
          endDate: endDate.toISOString(),
        },
        deposits: {
          total: deposits.totalAmount.toFixed(2),
          count: deposits.count,
          average: deposits.avgAmount.toFixed(2),
          growth: `${depositGrowth}%`,
        },
        withdrawals: {
          total: withdrawals.totalAmount.toFixed(2),
          count: withdrawals.count,
          average: withdrawals.avgAmount.toFixed(2),
        },
        transfers: {
          total: transfers.totalAmount.toFixed(2),
          count: transfers.count,
        },
        netCashFlow: (deposits.totalAmount - withdrawals.totalAmount).toFixed(
          2
        ),
        totalTransactions: deposits.count + withdrawals.count + transfers.count,
        accountsSummary: {
          totalAccounts: accounts.length,
          totalBalance: accounts
            .reduce((sum, acc) => sum + (acc.balance || 0), 0)
            .toFixed(2),
          totalEquity: accounts
            .reduce((sum, acc) => sum + (acc.equity || 0), 0)
            .toFixed(2),
        },
      },
    });
  } catch (error) {
    console.error("Monthly summary error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to generate monthly summary",
      error: error.message,
    });
  }
};

/**
 * Get year-to-date summary
 * @route GET /api/client/statement/ytd-summary
 */
const getYTDSummary = async (req, res) => {
  try {
    const userId = req.user.id;
    const { year } = req.query;

    const targetYear = year ? parseInt(year) : new Date().getFullYear();
    const startDate = new Date(targetYear, 0, 1);
    const endDate = new Date();

    // Get user accounts
    const accounts = await Account.find({ user: userId });
    const accountIds = accounts.map((acc) => acc._id);

    // Get monthly breakdown
    const monthlyData = await Deposit.aggregate([
      {
        $match: {
          account: { $in: accountIds },
          status: "Approved",
          approvedDate: { $gte: startDate, $lte: endDate },
        },
      },
      {
        $group: {
          _id: { month: { $month: "$approvedDate" } },
          totalDeposits: { $sum: "$amount" },
          count: { $sum: 1 },
        },
      },
      { $sort: { "_id.month": 1 } },
    ]);

    const withdrawalsByMonth = await Withdrawal.aggregate([
      {
        $match: {
          account: { $in: accountIds },
          status: "Approved",
          approvedDate: { $gte: startDate, $lte: endDate },
        },
      },
      {
        $group: {
          _id: { month: { $month: "$approvedDate" } },
          totalWithdrawals: { $sum: "$amount" },
        },
      },
    ]);

    // Combine monthly data
    const monthlyBreakdown = [];
    for (let i = 1; i <= 12; i++) {
      const depositData = monthlyData.find((m) => m._id.month === i);
      const withdrawalData = withdrawalsByMonth.find((m) => m._id.month === i);

      monthlyBreakdown.push({
        month: i,
        monthName: new Date(targetYear, i - 1).toLocaleString("en-US", {
          month: "short",
        }),
        deposits: depositData?.totalDeposits.toFixed(2) || "0.00",
        withdrawals: withdrawalData?.totalWithdrawals.toFixed(2) || "0.00",
        netFlow: (
          (depositData?.totalDeposits || 0) -
          (withdrawalData?.totalWithdrawals || 0)
        ).toFixed(2),
      });
    }

    // Calculate YTD totals
    const ytdDeposits = monthlyData.reduce(
      (sum, m) => sum + m.totalDeposits,
      0
    );
    const ytdWithdrawals = withdrawalsByMonth.reduce(
      (sum, m) => sum + m.totalWithdrawals,
      0
    );

    res.status(200).json({
      success: true,
      data: {
        year: targetYear,
        summary: {
          totalDeposits: ytdDeposits.toFixed(2),
          totalWithdrawals: ytdWithdrawals.toFixed(2),
          netCashFlow: (ytdDeposits - ytdWithdrawals).toFixed(2),
          currentBalance: accounts
            .reduce((sum, acc) => sum + (acc.balance || 0), 0)
            .toFixed(2),
          currentEquity: accounts
            .reduce((sum, acc) => sum + (acc.equity || 0), 0)
            .toFixed(2),
        },
        monthlyBreakdown,
      },
    });
  } catch (error) {
    console.error("YTD summary error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to generate YTD summary",
      error: error.message,
    });
  }
};

/**
 * Get transaction history with advanced filters
 * @route GET /api/client/statement/transaction-history
 */
const getTransactionHistory = async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      accountId,
      type, // deposit, withdrawal, transfer
      status,
      startDate,
      endDate,
      minAmount,
      maxAmount,
      page = 1,
      limit = 50,
    } = req.query;

    const skip = (page - 1) * limit;

    // Build account filter
    let accountFilter = { user: userId };
    if (accountId) {
      accountFilter._id = accountId;
    }

    const accounts = await Account.find(accountFilter).select("_id");
    const accountIds = accounts.map((acc) => acc._id);

    // Build date filter
    const dateFilter = {};
    if (startDate || endDate) {
      dateFilter.createdAt = {};
      if (startDate) dateFilter.createdAt.$gte = new Date(startDate);
      if (endDate) dateFilter.createdAt.$lte = new Date(endDate);
    }

    // Build amount filter
    const amountFilter = {};
    if (minAmount || maxAmount) {
      amountFilter.amount = {};
      if (minAmount) amountFilter.amount.$gte = parseFloat(minAmount);
      if (maxAmount) amountFilter.amount.$lte = parseFloat(maxAmount);
    }

    let transactions = [];

    // Fetch based on type
    if (!type || type === "deposit") {
      const deposits = await Deposit.find({
        account: { $in: accountIds },
        ...(status && { status }),
        ...dateFilter,
        ...amountFilter,
      })
        .populate("account", "mt5Account")
        .select(
          "amount status approvedDate paymentType transactionId createdAt"
        )
        .sort({ createdAt: -1 })
        .limit(parseInt(limit))
        .skip(skip);

      transactions.push(
        ...deposits.map((d) => ({
          id: d._id,
          date: d.createdAt,
          type: "Deposit",
          account: d.account?.mt5Account,
          amount: d.amount,
          status: d.status,
          reference: d.transactionId,
          details: d.paymentType,
        }))
      );
    }

    if (!type || type === "withdrawal") {
      const withdrawals = await Withdrawal.find({
        account: { $in: accountIds },
        ...(status && { status }),
        ...dateFilter,
        ...amountFilter,
      })
        .populate("account", "mt5Account")
        .select("amount status approvedDate paymentMethod createdAt")
        .sort({ createdAt: -1 })
        .limit(parseInt(limit))
        .skip(skip);

      transactions.push(
        ...withdrawals.map((w) => ({
          id: w._id,
          date: w.createdAt,
          type: "Withdrawal",
          account: w.account?.mt5Account,
          amount: w.amount,
          status: w.status,
          details: w.paymentMethod,
        }))
      );
    }

    if (!type || type === "transfer") {
      const transfers = await Transfer.find({
        $or: [
          { fromAccount: { $in: accountIds } },
          { toAccount: { $in: accountIds } },
        ],
        ...(status && { status }),
        ...dateFilter,
        ...amountFilter,
      })
        .populate(["fromAccount", "toAccount"], "mt5Account")
        .select("amount status createdAt")
        .sort({ createdAt: -1 })
        .limit(parseInt(limit))
        .skip(skip);

      transactions.push(
        ...transfers.map((t) => ({
          id: t._id,
          date: t.createdAt,
          type: "Transfer",
          fromAccount: t.fromAccount?.mt5Account,
          toAccount: t.toAccount?.mt5Account,
          amount: t.amount,
          status: t.status,
        }))
      );
    }

    // Sort all transactions by date
    transactions.sort((a, b) => new Date(b.date) - new Date(a.date));

    res.status(200).json({
      success: true,
      data: {
        transactions,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total: transactions.length,
        },
      },
    });
  } catch (error) {
    console.error("Transaction history error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch transaction history",
      error: error.message,
    });
  }
};

module.exports = {
  getAccountStatement,
  getConsolidatedStatement,
  getMonthlySummary,
  getYTDSummary,
  getTransactionHistory,
};
