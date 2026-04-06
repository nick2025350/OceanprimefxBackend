// Backend/controllers/admin/revenueAnalyticsController.js
const Deposit = require("../../models/Deposit");
const Withdrawal = require("../../models/Withdrawal");
const IBClientConfiguration = require("../../models/client/IBClientConfiguration");
const IBWithdrawal = require("../../models/IBWithdrawal");
const mongoose = require("mongoose");

/**
 * @desc    Get revenue analytics data with time-based filtering
 * @route   GET /api/admin/revenue-analytics?days=30
 * @access  Private (Admin/SuperAdmin)
 */
exports.getRevenueAnalytics = async (req, res) => {
  try {

    const { days = 30 } = req.query;
    const daysNum = parseInt(days);

    // Validate days parameter
    if (![7, 14, 30, 60, 90].includes(daysNum)) {
      return res.status(400).json({
        success: false,
        message: "Invalid days parameter. Allowed values: 7, 14, 30, 60, 90",
      });
    }

    // Calculate date range
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - daysNum);

    // 1. Total Deposits (Approved only)
    const depositsResult = await Deposit.aggregate([
      {
        $match: {
          status: "Approved",
          approvedDate: { $gte: startDate, $lte: endDate },
        },
      },
      {
        $group: {
          _id: null,
          totalDeposits: { $sum: "$amount" },
          count: { $sum: 1 },
        },
      },
    ]);

    const totalDeposits = depositsResult[0]?.totalDeposits || 0;
    const depositCount = depositsResult[0]?.count || 0;

    // 2. Total Withdrawals (Approved only)
    const withdrawalsResult = await Withdrawal.aggregate([
      {
        $match: {
          status: "Approved",
          approvedDate: { $gte: startDate, $lte: endDate },
        },
      },
      {
        $group: {
          _id: null,
          totalWithdrawals: { $sum: "$amount" },
          count: { $sum: 1 },
        },
      },
    ]);

    const totalWithdrawals = withdrawalsResult[0]?.totalWithdrawals || 0;
    const withdrawalCount = withdrawalsResult[0]?.count || 0;

    // 3. Net Revenue (Deposits - Withdrawals)
    const netRevenue = totalDeposits - totalWithdrawals;

    // 4. Total IB Commission (from approved IB withdrawals)
    const ibCommissionResult = await IBWithdrawal.aggregate([
      {
        $match: {
          status: "approved",
          approvedAt: { $gte: startDate, $lte: endDate },
        },
      },
      {
        $group: {
          _id: null,
          totalCommission: { $sum: "$amount" },
          count: { $sum: 1 },
        },
      },
    ]);

    const totalIBCommission = ibCommissionResult[0]?.totalCommission || 0;
    const ibCommissionCount = ibCommissionResult[0]?.count || 0;

    // 5. Number of Active IB Partners
    const activeIBPartners = await IBClientConfiguration.countDocuments({
      status: "active",
      createdAt: { $lte: endDate },
    });

    // 6. IB Trading Volume (sum of all IBbalance for active partners)
    const ibTradingVolumeResult = await IBClientConfiguration.aggregate([
      {
        $match: {
          status: "active",
          createdAt: { $lte: endDate },
        },
      },
      {
        $group: {
          _id: null,
          totalVolume: { $sum: "$IBbalance" },
        },
      },
    ]);

    const ibTradingVolume = ibTradingVolumeResult[0]?.totalVolume || 0;

    // Calculate growth percentages (compare with previous period)
    const previousPeriodStart = new Date(startDate);
    previousPeriodStart.setDate(previousPeriodStart.getDate() - daysNum);
    const previousPeriodEnd = new Date(startDate);

    // Previous period deposits
    const prevDepositsResult = await Deposit.aggregate([
      {
        $match: {
          status: "Approved",
          approvedDate: { $gte: previousPeriodStart, $lt: previousPeriodEnd },
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: "$amount" },
        },
      },
    ]);

    const prevDeposits = prevDepositsResult[0]?.total || 0;
    const depositGrowth =
      prevDeposits > 0
        ? (((totalDeposits - prevDeposits) / prevDeposits) * 100).toFixed(1)
        : totalDeposits > 0
          ? 100
          : 0;

    // Previous period withdrawals
    const prevWithdrawalsResult = await Withdrawal.aggregate([
      {
        $match: {
          status: "Approved",
          approvedDate: { $gte: previousPeriodStart, $lt: previousPeriodEnd },
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: "$amount" },
        },
      },
    ]);

    const prevWithdrawals = prevWithdrawalsResult[0]?.total || 0;
    const withdrawalGrowth =
      prevWithdrawals > 0
        ? (
          ((totalWithdrawals - prevWithdrawals) / prevWithdrawals) *
          100
        ).toFixed(1)
        : totalWithdrawals > 0
          ? 100
          : 0;

    // Previous period net revenue
    const prevNetRevenue = prevDeposits - prevWithdrawals;
    const revenueGrowth =
      prevNetRevenue > 0
        ? (((netRevenue - prevNetRevenue) / prevNetRevenue) * 100).toFixed(1)
        : netRevenue > 0
          ? 100
          : 0;

    // Send response
    res.status(200).json({
      success: true,
      period: {
        days: daysNum,
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
      },
      data: {
        deposits: {
          total: totalDeposits,
          count: depositCount,
          growth: parseFloat(depositGrowth),
        },
        withdrawals: {
          total: totalWithdrawals,
          count: withdrawalCount,
          growth: parseFloat(withdrawalGrowth),
        },
        netRevenue: {
          total: netRevenue,
          growth: parseFloat(revenueGrowth),
        },
        ibCommission: {
          total: totalIBCommission,
          count: ibCommissionCount,
        },
        ibPartners: {
          active: activeIBPartners,
        },
        ibTradingVolume: {
          total: ibTradingVolume,
        },
      },
    });
  } catch (error) {
    console.error("Error fetching revenue analytics:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch revenue analytics",
      error: error.message,
    });
  }
};

/**
 * @desc    Get time-series data for charts (daily/weekly breakdown)
 * @route   GET /api/admin/revenue-analytics/timeseries?days=30&granularity=daily
 * @access  Private (Admin/SuperAdmin)
 */
exports.getRevenueTimeSeries = async (req, res) => {
  try {
    const { days = 30, granularity = "daily" } = req.query;
    const daysNum = parseInt(days);

    // Validate parameters
    if (![7, 14, 30, 60, 90].includes(daysNum)) {
      return res.status(400).json({
        success: false,
        message: "Invalid days parameter. Allowed values: 7, 14, 30, 60, 90",
      });
    }

    if (!["daily", "weekly"].includes(granularity)) {
      return res.status(400).json({
        success: false,
        message: "Invalid granularity. Allowed values: daily, weekly",
      });
    }

    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - daysNum);

    let timeSeriesData = [];

    if (granularity === "daily") {
      // Generate daily data
      for (let i = 0; i < daysNum; i++) {
        const date = new Date(startDate);
        date.setDate(date.getDate() + i);
        const dayStart = new Date(
          date.getFullYear(),
          date.getMonth(),
          date.getDate()
        );
        const dayEnd = new Date(
          date.getFullYear(),
          date.getMonth(),
          date.getDate() + 1
        );

        // Get deposits for this day
        const dayDeposits = await Deposit.aggregate([
          {
            $match: {
              status: "Approved",
              approvedDate: { $gte: dayStart, $lt: dayEnd },
            },
          },
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
            },
          },
        ]);

        // Get withdrawals for this day
        const dayWithdrawals = await Withdrawal.aggregate([
          {
            $match: {
              status: "Approved",
              approvedDate: { $gte: dayStart, $lt: dayEnd },
            },
          },
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
            },
          },
        ]);

        const deposits = dayDeposits[0]?.total || 0;
        const withdrawals = dayWithdrawals[0]?.total || 0;
        const revenue = deposits - withdrawals;

        timeSeriesData.push({
          date: dayStart.toISOString().split("T")[0],
          day: date.toLocaleDateString("en-US", { weekday: "short" }),
          deposits,
          withdrawals,
          revenue,
        });
      }
    } else {
      // Generate weekly data
      const weeksCount = Math.ceil(daysNum / 7);
      for (let i = 0; i < weeksCount; i++) {
        const weekStart = new Date(startDate);
        weekStart.setDate(weekStart.getDate() + i * 7);
        const weekEnd = new Date(weekStart);
        weekEnd.setDate(weekEnd.getDate() + 7);

        // Ensure we don't go beyond endDate
        if (weekEnd > endDate) {
          weekEnd.setTime(endDate.getTime());
        }

        // Get deposits for this week
        const weekDeposits = await Deposit.aggregate([
          {
            $match: {
              status: "Approved",
              approvedDate: { $gte: weekStart, $lt: weekEnd },
            },
          },
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
            },
          },
        ]);

        // Get withdrawals for this week
        const weekWithdrawals = await Withdrawal.aggregate([
          {
            $match: {
              status: "Approved",
              approvedDate: { $gte: weekStart, $lt: weekEnd },
            },
          },
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
            },
          },
        ]);

        const deposits = weekDeposits[0]?.total || 0;
        const withdrawals = weekWithdrawals[0]?.total || 0;
        const revenue = deposits - withdrawals;

        timeSeriesData.push({
          name: `Week ${i + 1}`,
          startDate: weekStart.toISOString().split("T")[0],
          endDate: weekEnd.toISOString().split("T")[0],
          deposits,
          withdrawals,
          revenue,
        });
      }
    }

    res.status(200).json({
      success: true,
      period: {
        days: daysNum,
        granularity,
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
      },
      data: timeSeriesData,
    });
  } catch (error) {
    console.error("Error fetching revenue time series:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch revenue time series",
      error: error.message,
    });
  }
};
