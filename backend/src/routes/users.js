const express = require('express');
const bcrypt = require('bcryptjs');
const { body, param, query } = require('express-validator');
const User = require('../models/User');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/error');
const logger = require('../logger');

const router = express.Router();
router.use(authenticate);

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const doctorManagementJSON = (doctor) => ({
  id: doctor._id.toString(),
  name: doctor.name,
  email: doctor.email,
  specialty: doctor.specialty || '',
  isActive: doctor.isActive !== false,
});

router.get(
  '/doctors/management',
  authorize('admin'),
  [query('q').optional().isString().trim().isLength({ max: 100 })],
  validate,
  asyncHandler(async (req, res) => {
    const filter = { role: 'doctor' };
    if (req.query.q) {
      const search = new RegExp(escapeRegex(req.query.q), 'i');
      filter.$or = [{ name: search }, { specialty: search }];
    }
    const doctors = await User.find(filter).sort('name');
    res.json(doctors.map(doctorManagementJSON));
  })
);

router.get('/doctors', asyncHandler(async (req, res) => {
  const doctors = await User.find({ role: 'doctor', isActive: { $ne: false } }).sort('name');
  res.json(doctors.map((doctor) => ({
    id: doctor._id.toString(),
    name: doctor.name,
    specialty: doctor.specialty,
  })));
}));

router.patch(
  '/doctors/:id',
  authorize('admin'),
  [
    param('id').isMongoId(),
    body('name').optional().trim().isLength({ min: 2, max: 100 }),
    body('specialty').optional().trim().isLength({ max: 100 }),
    body().custom((value) => (
      value !== null
      && typeof value === 'object'
      && !Array.isArray(value)
      && ['name', 'specialty'].some((key) => value[key] !== undefined)
      && Object.keys(value).every((key) => ['name', 'specialty'].includes(key))
    )).withMessage('provide name and/or specialty only'),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const doctor = await User.findOne({ _id: req.params.id, role: 'doctor' });
    if (!doctor) return res.status(404).json({ error: 'Doctor not found' });
    if (req.body.name !== undefined) doctor.name = req.body.name;
    if (req.body.specialty !== undefined) doctor.specialty = req.body.specialty;
    await doctor.save();
    logger.info('doctor_updated', { by: req.user.id, doctorId: doctor.id });
    res.json(doctorManagementJSON(doctor));
  })
);

router.patch(
  '/doctors/:id/status',
  authorize('admin'),
  [param('id').isMongoId(), body('isActive').isBoolean().toBoolean()],
  validate,
  asyncHandler(async (req, res) => {
    const doctor = await User.findOneAndUpdate(
      { _id: req.params.id, role: 'doctor' },
      { $set: { isActive: req.body.isActive } },
      { new: true, runValidators: true }
    );
    if (!doctor) return res.status(404).json({ error: 'Doctor not found' });
    logger.info('doctor_status_changed', { by: req.user.id, doctorId: doctor.id, isActive: doctor.isActive });
    res.json(doctorManagementJSON(doctor));
  })
);

router.post(
  '/',
  authorize('admin'),
  [
    body('name').trim().isLength({ min: 2, max: 100 }),
    body('email').isEmail().normalizeEmail(),
    body('password').isLength({ min: 8, max: 128 }),
    body('role').isIn(['doctor', 'admin']),
    body('specialty').optional().trim().isLength({ max: 100 }),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const { name, email, password, role, specialty } = req.body;
    if (await User.exists({ email })) return res.status(409).json({ error: 'Email already registered' });
    const user = await User.create({ name, email, role, specialty, passwordHash: await bcrypt.hash(password, 12) });
    logger.info('staff_created', { by: req.user.id, userId: user.id, role });
    res.status(201).json(user.toSafeJSON());
  })
);

module.exports = router;
