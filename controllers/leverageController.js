// backend/controllers/leverageController.js - UPDATED VERSION
const Leverage = require("../models/Leverage");

// @desc    Get all leverages
// @route   GET /api/leverages
// @access  Public
exports.getLeverages = async (req, res, next) => {
  try {
    const leverages = await Leverage.find().sort({ value: 1 }); // Sort by value ascending

    res.status(200).json({
      success: true,
      count: leverages.length,
      data: leverages,
    });
  } catch (error) {
    console.error("Error fetching leverages:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching leverages",
      error: error.message,
    });
  }
};

// @desc    Create new leverage
// @route   POST /api/leverages
// @access  Private/Admin
exports.createLeverage = async (req, res, next) => {
  try {
    const { name, value, active } = req.body;

    console.log("body request:", req.body);

    // Validation
    if (!name || !value) {
      return res.status(400).json({
        success: false,
        message: "Name and value are required",
      });
    }

    // Check for duplicate name or value
    const existingLeverage = await Leverage.findOne({
      $or: [{ name }, { value }],
    });

    console.log("exist:", existingLeverage);

    if (existingLeverage) {
      return res.status(400).json({
        success: false,
        message: "Leverage with this name or value already exists",
      });
    }

    // Create leverage
    const leverage = await Leverage.create({
      name,
      value: Number(value), // Ensure it's a number
      active: active !== undefined ? active : true,
    });

    res.status(201).json({
      success: true,
      message: "Leverage created successfully",
      data: leverage,
    });
  } catch (error) {
    console.error("Error creating leverage:", error);

    // Handle validation errors
    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: Object.values(error.errors)
          .map((e) => e.message)
          .join(", "),
      });
    }

    // Handle duplicate key errors
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: "Leverage already exists",
      });
    }

    res.status(500).json({
      success: false,
      message: "Error creating leverage",
      error: error.message,
    });
  }
};

// @desc    Update leverage
// @route   PUT /api/leverages/:id
// @access  Private/Admin
exports.updateLeverage = async (req, res, next) => {
  try {
    const { name, value, active } = req.body;

    let leverage = await Leverage.findById(req.params.id);

    if (!leverage) {
      return res.status(404).json({
        success: false,
        message: `Leverage not found with id of ${req.params.id}`,
      });
    }

    // Prepare update data
    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (value !== undefined) updateData.value = Number(value);
    if (active !== undefined) updateData.active = active;

    // Update leverage
    leverage = await Leverage.findByIdAndUpdate(req.params.id, updateData, {
      new: true,
      runValidators: true,
    });

    res.status(200).json({
      success: true,
      message: "Leverage updated successfully",
      data: leverage,
    });
  } catch (error) {
    console.error("Error updating leverage:", error);

    // Handle validation errors
    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: Object.values(error.errors)
          .map((e) => e.message)
          .join(", "),
      });
    }

    // Handle duplicate key errors
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: "Leverage name or value already exists",
      });
    }

    res.status(500).json({
      success: false,
      message: "Error updating leverage",
      error: error.message,
    });
  }
};

// @desc    Delete leverage
// @route   DELETE /api/leverages/:id
// @access  Private/Admin
exports.deleteLeverage = async (req, res, next) => {
  try {
    const leverage = await Leverage.findById(req.params.id);

    if (!leverage) {
      return res.status(404).json({
        success: false,
        message: `Leverage not found with id of ${req.params.id}`,
      });
    }

    await leverage.deleteOne();

    res.status(200).json({
      success: true,
      message: "Leverage deleted successfully",
      data: {},
    });
  } catch (error) {
    console.error("Error deleting leverage:", error);
    res.status(500).json({
      success: false,
      message: "Error deleting leverage",
      error: error.message,
    });
  }
};
