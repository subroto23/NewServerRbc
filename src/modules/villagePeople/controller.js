// ======================================================
// CONTROLLER FILE
// File:
// controller.js
// ======================================================

const createHttpError = require(
  "http-errors"
);

const { ObjectId } = require(
  "mongodb"
);

const {
  villagePeople,
} = require("../../Dbconfig/DatabaseConfig");
const { keepVersion } = require("../trash/store");

// এডিট ফর্মে যা থাকে শুধু তাই বদলানো যায়
const EDITABLE = [
  "name", "gender", "fatherId", "motherId", "mobile", "whatsapp", "facebook", "email",
  "occupation", "dateOfBirth", "dateOfDeath", "bloodGroup", "nid", "profileImage",
];
/** NID নম্বর দেখেন শুধু অ্যাডমিন ও যাঁকে "গ্রামবাসীর তথ্য" অনুমতি দেওয়া হয়েছে। */
const seesNid = (req) =>
  req.user?.role === "admin" || (req.user?.permissions || []).some((p) => p.startsWith("villagers:"));
const view = (req, person) => {
  if (!person || seesNid(req)) return person;
  const { nid, ...rest } = person;
  return rest;
};
const toId = (value) => {
  if (!ObjectId.isValid(value)) throw createHttpError(400, "অবৈধ আইডি");
  return new ObjectId(value);
};

// ======================================================
// CREATE PERSON
// ======================================================

const createVillagePersonController =
  async (req, res, next) => {
    try {
      const {
        name,
        gender,
        fatherId,
        motherId,
        mobile,
        whatsapp,
        facebook,
        email,
        occupation,
        dateOfBirth,
        dateOfDeath,
        bloodGroup,
        nid,
        profileImage,
      } = req.body;

      // ============================================
      // VALIDATION
      // ============================================

      if (!name) {
        throw createHttpError(
          400,
          "Name is required"
        );
      }

      // ============================================
      // DATA
      // ============================================

      const data = {
        name,

        gender: gender || "",

        fatherId: fatherId
          ? toId(fatherId)
          : null,

        motherId: motherId
          ? toId(motherId)
          : null,

        spouseIds: [],

        childrenIds: [],

        mobile: mobile || "",

        whatsapp: whatsapp || "",

        facebook: facebook || "",

        email: email || "",

        occupation: occupation || "",

        bloodGroup: bloodGroup || "",

        nid: nid || "",

        profileImage:
          profileImage || "",

        dateOfBirth:
          dateOfBirth || null,

        dateOfDeath:
          dateOfDeath || null,

        isAlive: dateOfDeath
          ? false
          : true,

        createdAt: new Date(),

        updatedAt: new Date(),
      };

      // ============================================
      // INSERT
      // ============================================

      const result =
        await villagePeople.insertOne(
          data
        );

      // ============================================
      // UPDATE FATHER
      // ============================================

      if (fatherId) {
        await villagePeople.updateOne(
          {
            _id: toId(fatherId),
          },
          {
            $addToSet: {
              childrenIds:
                result.insertedId,
            },
          }
        );
      }

      // ============================================
      // UPDATE MOTHER
      // ============================================

      if (motherId) {
        await villagePeople.updateOne(
          {
            _id: toId(motherId),
          },
          {
            $addToSet: {
              childrenIds:
                result.insertedId,
            },
          }
        );
      }

      return res.status(201).json({
        success: true,

        message:
          "Person created successfully",

        insertedId:
          result.insertedId,
      });
    } catch (error) {
      next(error);
    }
  };

// ======================================================
// GET ALL PEOPLE
// ======================================================

const getAllVillagePeopleController =
  async (req, res, next) => {
    try {
      const result =
        await villagePeople
          .find({})
          .sort({ name: 1 })
          .toArray();

      return res.status(200).json({
        success: true,
        data: result.map((p) => view(req, p)),
      });
    } catch (error) {
      next(error);
    }
  };

// ======================================================
// GET SINGLE PERSON
// ======================================================

const getSingleVillagePersonController =
  async (req, res, next) => {
    try {
      const { id } = req.params;

      const person =
        await villagePeople.findOne({
          _id: new ObjectId(id),
        });

      if (!person) {
        throw createHttpError(
          404,
          "Person not found"
        );
      }

      // ============================================
      // FATHER
      // ============================================

      let father = null;

      if (person.fatherId) {
        father =
          await villagePeople.findOne({
            _id: person.fatherId,
          });
      }

      // ============================================
      // MOTHER
      // ============================================

      let mother = null;

      if (person.motherId) {
        mother =
          await villagePeople.findOne({
            _id: person.motherId,
          });
      }

      // ============================================
      // SPOUSES
      // ============================================

      let spouses = [];

      if (
        person.spouseIds &&
        person.spouseIds.length > 0
      ) {
        spouses =
          await villagePeople
            .find({
              _id: {
                $in:
                  person.spouseIds,
              },
            })
            .toArray();
      }

      // ============================================
      // CHILDREN
      // ============================================

      let children = [];

      if (
        person.childrenIds &&
        person.childrenIds.length > 0
      ) {
        children =
          await villagePeople
            .find({
              _id: {
                $in:
                  person.childrenIds,
              },
            })
            .toArray();
      }

      return res.status(200).json({
        success: true,

        data: {
          ...view(req, person),
          father: view(req, father),
          mother: view(req, mother),
          spouses: spouses.map((p) => view(req, p)),
          children: children.map((p) => view(req, p)),
        },
      });
    } catch (error) {
      next(error);
    }
  };

// ======================================================
// UPDATE PERSON
// ======================================================

const updateVillagePersonController =
  async (req, res, next) => {
    try {
      const { id } = req.params;

      const _id = new ObjectId(id);
      const before = await villagePeople.findOne({ _id });
      if (!before) throw createHttpError(404, "Person not found");

      const updateData = { updatedAt: new Date() };
      for (const key of EDITABLE) {
        const value = req.body?.[key];
        if (value === undefined || (key === "nid" && !seesNid(req))) continue;
        if (key === "fatherId" || key === "motherId") updateData[key] = value ? toId(value) : null;
        else if (value === null || typeof value === "string") updateData[key] = value;
      }
      if (updateData.name !== undefined && !String(updateData.name || "").trim()) throw createHttpError(400, "Name is required");

      // ভুল এডিট হলে আগের তথ্য ফেরানো যায়
      await keepVersion(villagePeople, before);

      await villagePeople.updateOne(
        {
          _id: new ObjectId(id),
        },
        {
          $set: updateData,
        }
      );

      return res.status(200).json({
        success: true,

        message:
          "Person updated successfully",
      });
    } catch (error) {
      next(error);
    }
  };

// ======================================================
// DELETE PERSON
// ======================================================

const deleteVillagePersonController =
  async (req, res, next) => {
    try {
      const { id } = req.params;

      await villagePeople.deleteOne({
        _id: new ObjectId(id),
      });

      return res.status(200).json({
        success: true,

        message:
          "Person deleted successfully",
      });
    } catch (error) {
      next(error);
    }
  };

// ======================================================
// ADD SPOUSE
// ======================================================

const addSpouseController = async (
  req,
  res,
  next
) => {
  try {
    const { id } = req.params;

    const { spouseId } = req.body;

    if (!spouseId) {
      throw createHttpError(
        400,
        "Spouse ID is required"
      );
    }

    // ============================================
    // UPDATE PERSON
    // ============================================

    await villagePeople.updateOne(
      {
        _id: new ObjectId(id),
      },
      {
        $addToSet: {
          spouseIds:
            toId(spouseId),
        },
      }
    );

    // ============================================
    // UPDATE SPOUSE
    // ============================================

    await villagePeople.updateOne(
      {
        _id: toId(spouseId),
      },
      {
        $addToSet: {
          spouseIds:
            new ObjectId(id),
        },
      }
    );

    return res.status(200).json({
      success: true,

      message:
        "Spouse added successfully",
    });
  } catch (error) {
    next(error);
  }
};

// ======================================================
// ADD CHILD
// ======================================================

const addChildController = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { childId } = req.body;

    if (!childId) {
      throw createHttpError(400, "Child ID is required");
    }

    // ============================================
    // GET PARENT
    // ============================================
    const parent = await villagePeople.findOne({
      _id: new ObjectId(id),
    });

    if (!parent) {
      throw createHttpError(404, "Parent not found");
    }

    const childObjectId = toId(childId);

    // ============================================
    // 1. UPDATE PARENT -> ADD CHILD
    // ============================================
    await villagePeople.updateOne(
      { _id: new ObjectId(id) },
      {
        $addToSet: {
          childrenIds: childObjectId,
        },
      }
    );

    // ============================================
    // 2. UPDATE CHILD -> SET FATHER/MOTHER
    // ============================================
    if (parent.gender === "Male") {
      await villagePeople.updateOne(
        { _id: childObjectId },
        {
          $set: {
            fatherId: new ObjectId(id),
          },
        }
      );
    } else {
      await villagePeople.updateOne(
        { _id: childObjectId },
        {
          $set: {
            motherId: new ObjectId(id),
          },
        }
      );
    }

    // ============================================
    // 3.  AUTO ADD CHILD TO SPOUSE ALSO
    // ============================================
    if (parent.spouseIds && parent.spouseIds.length > 0) {
      for (const spouseId of parent.spouseIds) {
        const spouseObjectId = toId(spouseId);

        // spouse -> add child
        await villagePeople.updateOne(
          { _id: spouseObjectId },
          {
            $addToSet: {
              childrenIds: childObjectId,
            },
          }
        );

        // child -> also link second parent
        const spouse = await villagePeople.findOne({
          _id: spouseObjectId,
        });

        if (spouse) {
          if (spouse.gender === "Male") {
            await villagePeople.updateOne(
              { _id: childObjectId },
              {
                $set: {
                  fatherId: spouseObjectId,
                },
              }
            );
          } else {
            await villagePeople.updateOne(
              { _id: childObjectId },
              {
                $set: {
                  motherId: spouseObjectId,
                },
              }
            );
          }
        }
      }
    }

    return res.status(200).json({
      success: true,
      message: "Child added successfully (including spouse)",
    });
  } catch (error) {
    next(error);
  }
};

// ======================================================
// FAMILY TREE
// ======================================================

const getFamilyTreeController =
  async (req, res, next) => {
    try {
      const { id } = req.params;

      // ============================================
      // PERSON
      // ============================================

      const person =
        await villagePeople.findOne({
          _id: new ObjectId(id),
        });

      if (!person) {
        throw createHttpError(
          404,
          "Person not found"
        );
      }

      // ============================================
      // FATHER
      // ============================================

      let father = null;

      if (person.fatherId) {
        father =
          await villagePeople.findOne({
            _id: person.fatherId,
          });
      }

      // ============================================
      // MOTHER
      // ============================================

      let mother = null;

      if (person.motherId) {
        mother =
          await villagePeople.findOne({
            _id: person.motherId,
          });
      }

      // ============================================
      // SPOUSES
      // ============================================

      let spouses = [];

      if (
        person.spouseIds &&
        person.spouseIds.length > 0
      ) {
        spouses =
          await villagePeople
            .find({
              _id: {
                $in:
                  person.spouseIds,
              },
            })
            .toArray();
      }

      // ============================================
      // CHILDREN
      // ============================================

      let children = [];

      if (
        person.childrenIds &&
        person.childrenIds.length > 0
      ) {
        children =
          await villagePeople
            .find({
              _id: {
                $in:
                  person.childrenIds,
              },
            })
            .toArray();
      }

      return res.status(200).json({
        success: true,

        data: {
          person: view(req, person),
          father: view(req, father),
          mother: view(req, mother),
          spouses: spouses.map((p) => view(req, p)),
          children: children.map((p) => view(req, p)),
        },
      });
    } catch (error) {
      next(error);
    }
  };

// ======================================================
// EXPORT
// ======================================================

module.exports = {
  createVillagePersonController,

  getAllVillagePeopleController,

  getSingleVillagePersonController,

  updateVillagePersonController,

  deleteVillagePersonController,

  addSpouseController,

  addChildController,

  getFamilyTreeController,
};