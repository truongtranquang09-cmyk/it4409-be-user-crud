require("dotenv").config({ quiet: true });
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json());

const MONGO_URI = process.env.MONGO_URI;

mongoose
  .connect(MONGO_URI)
  .then(() => console.log("Connected to MongoDB"))
  .catch((err) => console.error("MongoDB Error:", err));

const UserSchema = new mongoose.Schema({
  name: {
    type: String,
    trim: true,
    required: [true, "Name is required"],
    minlength: [2, "Name must be at least 2 characters"],
  },
  age: {
    type: Number,
    required: [true, "Age is required"],
    min: [0, "Age must be >= 0"],
    validate: {
      validator: Number.isInteger,
      message: "Age must be an integer",
    },
  },
  email: {
    type: String,
    trim: true,
    unique: true,
    required: [true, "Email is required"],
    match: [/^\S+@\S+\.\S+$/, "Invalid email"],
  },
  address: {
    type: String,
    trim: true,
  },
});

const User = mongoose.model("User", UserSchema);

const MAX_LIMIT = 100;

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const TONES = ["\u0300", "\u0301", "\u0309", "\u0303", "\u0323"];
const TONE_PAIRS = [["o", "a"], ["o", "e"], ["u", "y"]];

const toneVariants = new Map();
TONE_PAIRS.forEach(([first, second]) => {
  TONES.forEach((tone) => {
    const onFirst = (first + tone + second).normalize("NFC");
    const onSecond = (first + second + tone).normalize("NFC");
    const group = `(?:${onFirst}|${onSecond})`;
    toneVariants.set(onFirst, group);
    toneVariants.set(onSecond, group);
  });
});

const toneVariantPattern = new RegExp([...toneVariants.keys()].join("|"), "g");

const buildSearchPattern = (text) => {
  const normalized = text.normalize("NFC").toLowerCase();
  return escapeRegex(normalized).replace(toneVariantPattern, (match) =>
    toneVariants.get(match)
  );
};

const pickFields = (body) => {
  const fields = {};
  ["name", "email", "address"].forEach((key) => {
    if (body[key] !== undefined && body[key] !== null) {
      fields[key] = String(body[key]).trim();
    }
  });
  if (body.age !== undefined && body.age !== null) {
    fields.age = String(body.age).trim() === "" ? NaN : Number(body.age);
  }
  return fields;
};

const handleError = (err, res) => {
  if (err.code === 11000) {
    return res.status(409).json({ error: "Email already exists" });
  }
  if (err.name === "ValidationError" || err.name === "CastError") {
    return res.status(400).json({ error: err.message });
  }
  return res.status(500).json({ error: err.message });
};

app.get("/api/users", async (req, res) => {
  try {
    let page = parseInt(req.query.page, 10);
    let limit = parseInt(req.query.limit, 10);
    if (!Number.isInteger(page) || page < 1) page = 1;
    if (!Number.isInteger(limit) || limit < 1) limit = 5;
    if (limit > MAX_LIMIT) limit = MAX_LIMIT;

    const search = String(req.query.search || "").trim();
    const pattern = buildSearchPattern(search);
    const filter = search
      ? {
          $or: [
            { name: { $regex: pattern, $options: "i" } },
            { email: { $regex: pattern, $options: "i" } },
            { address: { $regex: pattern, $options: "i" } },
          ],
        }
      : {};

    const skip = (page - 1) * limit;

    const [users, total] = await Promise.all([
      User.find(filter).sort({ _id: 1 }).skip(skip).limit(limit),
      User.countDocuments(filter),
    ]);

    res.json({
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      data: users,
    });
  } catch (err) {
    handleError(err, res);
  }
});

app.post("/api/users", async (req, res) => {
  try {
    const newUser = await User.create(pickFields(req.body));
    res.status(201).json({
      message: "User created successfully",
      data: newUser,
    });
  } catch (err) {
    handleError(err, res);
  }
});

app.put("/api/users/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid user ID" });
    }

    const updates = pickFields(req.body);
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No fields to update" });
    }

    const updatedUser = await User.findByIdAndUpdate(id, updates, {
      new: true,
      runValidators: true,
    });

    if (!updatedUser) {
      return res.status(404).json({ error: "User not found" });
    }

    res.json({
      message: "User updated successfully",
      data: updatedUser,
    });
  } catch (err) {
    handleError(err, res);
  }
});

app.delete("/api/users/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid user ID" });
    }

    const deletedUser = await User.findByIdAndDelete(id);
    if (!deletedUser) {
      return res.status(404).json({ error: "User not found" });
    }

    res.json({ message: "User deleted successfully" });
  } catch (err) {
    handleError(err, res);
  }
});

app.use((req, res) => {
  res.status(404).json({ error: "Route not found" });
});

app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON body" });
  }
  res.status(500).json({ error: err.message });
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});