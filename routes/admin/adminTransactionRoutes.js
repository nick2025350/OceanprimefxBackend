const express = require("express");
const {
  getAllTransactions,
} = require("../../controllers/admin/adminTransactionController");
const { protect, authorize } = require("../../middlewares/auth");
const router = express.Router();

// Apply authentication middleware
router.use(protect);
router.use(authorize("admin"));

// Get all transactions
router.get("/", getAllTransactions);

module.exports = router;
