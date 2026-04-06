// backend/models/Group.js
const mongoose = require("mongoose");

const GroupSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Please add a name"],
      unique: true,
      trim: true,
    },
    value: {
      type: String,
      required: [true, "Please add a value"],
      trim: true,
    },
    description: {
      type: String,
      required: [true, "Please add a description"],
      trim: true,
    },
    leverages: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Leverage",
        required: [true, "Please add leverage"],
      },
    ],
    platforms: {
      type: String,
      default: "",
      trim: true,
    },

    active: {
      type: Boolean,
      default: true,
    },
  },

  { timestamps: true }
);

module.exports = mongoose.model("Group", GroupSchema);
