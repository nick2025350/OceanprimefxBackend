const Profile = require('../../models/client/Profile')
const User = require('../../models/User');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { required } = require('joi');
const ALLOWED_FILE_TYPES = {
    'application/pdf': {
        extensions: ['.pdf'],
        magicNumbers: [0x25, 0x50, 0x44, 0x46] // %PDF
    },
    'image/jpeg': {
        extensions: ['.jpg', '.jpeg'],
        magicNumbers: [0xFF, 0xD8, 0xFF] // JPEG signature
    },
    'image/png': {
        extensions: ['.png'],
        magicNumbers: [0x89, 0x50, 0x4E, 0x47] // PNG signature
    },
    'image/gif': {
        extensions: ['.gif'],
        magicNumbers: [0x47, 0x49, 0x46] // GIF signature
    },
    'image/webp': {
        extensions: ['.webp'],
        magicNumbers: [0x52, 0x49, 0x46, 0x46] // WEBP signature
    },
    'image/bmp': {
        extensions: ['.bmp'],
        magicNumbers: [0x42, 0x4D] // BMP signature
    }
};

// Allowed extensions list
const ALLOWED_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp'];
// Configure multer for file uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadDir = 'uploads/documents';

        // Create directory if it doesn't exist
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }

        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const fileExt = path.extname(file.originalname);
        cb(null, `${file.fieldname}-${uniqueSuffix}${fileExt}`);
    }
});

// File filter for document uploads
const fileFilter = (req, file, cb) => {
    console.log("File filter called");
    // Check if file exists
    if (!file) {
        return cb(new Error('No file uploaded'), false);
    }

    // Get file extension
    const fileExt = path.extname(file.originalname).toLowerCase();

    // Check if MIME type is allowed
    const isMimeAllowed = Object.keys(ALLOWED_FILE_TYPES).includes(file.mimetype);

    // Check if extension is allowed
    const isExtAllowed = ALLOWED_EXTENSIONS.includes(fileExt);

    // Check if extension matches MIME type
    let isMimeExtMatch = false;
    if (isMimeAllowed) {
        const allowedExts = ALLOWED_FILE_TYPES[file.mimetype].extensions;
        isMimeExtMatch = allowedExts.includes(fileExt);
    }

    // Additional security: Check for double extensions (e.g., .jpg.php)
    const hasDoubleExtension = file.originalname.split('.').length > 2;
    if (hasDoubleExtension) {
        return cb(new Error('Invalid file name: Double extensions are not allowed'), false);
    }

    // Check for malicious characters in filename
    const maliciousPatterns = /[<>:"|?*\\/]/g;
    if (maliciousPatterns.test(file.originalname)) {
        return cb(new Error('Invalid file name: Contains special characters'), false);
    }

    if (isMimeAllowed && isExtAllowed && isMimeExtMatch) {
        cb(null, true);
    } else {
        let errorMessage = 'Invalid file type. Only ';
        const allowedTypes = [];
        for (const [mime, config] of Object.entries(ALLOWED_FILE_TYPES)) {
            allowedTypes.push(config.extensions.join(', '));
        }
        errorMessage += `${allowedTypes.join(' and ')} files are allowed.`;
        cb(new Error(errorMessage), false);
    }
};

const upload = multer({
    storage: storage,
    limits: {
        fileSize: 5 * 1024 * 1024, // 10MB max file size
        files: 10, // Maximum number of files
        fieldSize: 10 * 1024 * 1024 // Max field size
    },
    fileFilter: fileFilter
});

// Middleware for handling document uploads
exports.uploadDocuments = upload.fields([
    { name: 'idDocument', maxCount: 1 },
    { name: 'address1Document', maxCount: 1 },
    { name: 'address2Document', maxCount: 1 }
]);

// Get user profile
exports.getProfile = async (req, res) => {
    try {
        // Find profile for the authenticated user
        const profile = await Profile.findOne({ user: req.user.id });
        const user = await User.findById(req.user.id);


        if (!profile) {
            return res.status(200).json({
                success: true,
                data: {
                    personalInfo: {
                        firstName: user.firstName,
                        lastName: user.lastName,
                        dateofbirth: user.dateofbirth,
                        phone: user.phone,
                        email: user.email
                    }
                }
            });
        }

        // Add the fixed user data to the response
        const responseData = {
            ...profile.toObject(),
            personalInfo: {
                firstName: user.firstName,
                lastName: user.lastName,
                dateofbirth: user.dateofbirth,
                phone: user.phone,
                email: user.email
            }
        };

        res.status(200).json({
            success: true,
            data: responseData
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Server error',
            error: error.message
        });
    }
};

// Update personal information
exports.updatePersonalInfo = async (req, res) => {
    try {
        const { educationLevel, otherEducation, isEmployed } = req.body;

        // Prepare update data
        const updateData = {
            educationLevel,
            otherEducation,
            isEmployed: isEmployed === 'yes',
            updatedAt: Date.now()
        };

        // Add file paths if files were uploaded
        if (req.files) {
            if (req.files.idDocument) {
                updateData.idDocument = req.files.idDocument[0].path;
            }
            if (req.files.address1Document) {
                updateData.address1Document = req.files.address1Document[0].path;
            }
            if (req.files.address2Document) {
                updateData.address2Document = req.files.address2Document[0].path;
            }
        }

        // Find and update profile or create if it doesn't exist
        let profile = await Profile.findOne({ user: req.user.id });

        if (profile) {
            profile = await Profile.findOneAndUpdate(
                { user: req.user.id },
                { $set: updateData },
                { new: true }
            );
        } else {
            // Create new profile with user reference
            updateData.user = req.user.id;
            profile = await Profile.create(updateData);
        }

        // Populate user data for notifications
        await profile.populate('user', 'firstname lastname email');

        // Trigger notifications for admin about profile update
        if (req.notificationTriggers) {
            await req.notificationTriggers.handleProfileUpdate(
                profile.toObject(),
                req.user.id
            );
        }

        res.status(200).json({
            success: true,
            message: 'Personal information updated successfully',
            data: profile
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Server error',
            error: error.message
        });
    }
};

// Update account details
exports.updateAccountDetails = async (req, res) => {
    try {
        const { bankName, accountHolderName, accountNumber, ifscSwiftCode } = req.body;

        // Prepare bank details object
        const bankDetails = {
            bankName,
            accountHolderName,
            accountNumber,
            ifscSwiftCode
        };

        // Find and update profile or create if it doesn't exist
        let profile = await Profile.findOne({ user: req.user.id });

        if (profile) {
            profile = await Profile.findOneAndUpdate(
                { user: req.user.id },
                {
                    $set: {
                        bankDetails,
                        updatedAt: Date.now()
                    }
                },
                { new: true }
            );
        } else {
            // Create new profile with user reference and bank details
            profile = await Profile.create({
                user: req.user.id,
                bankDetails
            });
        }

        // Populate user data for notifications
        await profile.populate('user', 'firstname lastname email');

        // Trigger notifications for admin about profile update
        if (req.notificationTriggers) {
            await req.notificationTriggers.handleProfileUpdate(
                profile.toObject(),
                req.user.id
            );
        }

        res.status(200).json({
            success: true,
            message: 'Account details updated successfully',
            data: profile
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Server error',
            error: error.message
        });
    }
};

// Update wallet details
exports.updateWalletDetails = async (req, res) => {
    try {
        const { tetherWalletAddress, ethWalletAddress, accountNumber, trxWalletAddress } = req.body;

        // Prepare wallet details object
        const walletDetails = {
            tetherWalletAddress,
            ethWalletAddress,
            accountNumber,
            trxWalletAddress
        };

        // Find and update profile or create if it doesn't exist
        let profile = await Profile.findOne({ user: req.user.id });

        if (profile) {
            profile = await Profile.findOneAndUpdate(
                { user: req.user.id },
                {
                    $set: {
                        walletDetails,
                        updatedAt: Date.now()
                    }
                },
                { new: true }
            );
        } else {
            // Create new profile with user reference and wallet details
            profile = await Profile.create({
                user: req.user.id,
                walletDetails
            });
        }

        // Populate user data for notifications
        await profile.populate('user', 'firstname lastname email');

        // Trigger notifications for admin about profile update
        if (req.notificationTriggers) {
            await req.notificationTriggers.handleProfileUpdate(
                profile.toObject(),
                req.user.id
            );
        }

        res.status(200).json({
            success: true,
            message: 'Wallet details updated successfully',
            data: profile
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Server error',
            error: error.message
        });
    }
};