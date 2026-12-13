import mongoose, { Schema, Document } from 'mongoose';
import { UserRole } from '@shared/types/auth.types';
import { IUserDocumentLike, IMongooseUserModel } from '../repositories/userRepository';

export interface IUserDocument extends Document {
  email: string;
  passwordHash: string;
  role: string;
  organizationId: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUserDocument>(
  {
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      index: true
    },
    passwordHash: {
      type: String,
      required: [true, 'Password hash is required']
    },
    role: {
      type: String,
      enum: Object.values(UserRole),
      default: UserRole.MEMBER,
      required: true
    },
    organizationId: {
      type: String,
      required: [true, 'Organization (Tenant) ID is required'],
      trim: true,
      index: true
    },
    isActive: {
      type: Boolean,
      default: true,
      required: true
    }
  },
  {
    timestamps: true
  }
);

const UserModel = mongoose.models.User || mongoose.model<IUserDocument>('User', UserSchema);

/**
 * Adapter conforming Mongoose UserModel cleanly to IMongooseUserModel for MongoUserRepository.
 */
export const mongooseUserModelAdapter: IMongooseUserModel = {
  async findOne(query: { email: string }): Promise<IUserDocumentLike | null> {
    return (await UserModel.findOne(query).exec()) as IUserDocumentLike | null;
  },
  async findById(id: string): Promise<IUserDocumentLike | null> {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return null;
    }
    return (await UserModel.findById(id).exec()) as IUserDocumentLike | null;
  },
  async create(data): Promise<IUserDocumentLike> {
    return (await UserModel.create(data)) as unknown as IUserDocumentLike;
  }
};

export default UserModel;
