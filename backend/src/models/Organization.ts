import mongoose, { Schema, Document } from 'mongoose';
import { TenantStatus } from '@shared/types/tenant.types';
import { IMongooseOrganizationModel, ITenantKeyDocumentLike } from '../middleware/verifySignature';

export interface IOrganizationDocument extends Document {
  name: string;
  slug: string;
  status: TenantStatus;
  publicKey?: string;
  keyId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const OrganizationSchema = new Schema<IOrganizationDocument>(
  {
    name: {
      type: String,
      required: [true, 'Organization name is required'],
      trim: true
    },
    slug: {
      type: String,
      required: [true, 'Organization slug is required'],
      unique: true,
      lowercase: true,
      trim: true,
      index: true
    },
    status: {
      type: String,
      enum: ['active', 'suspended', 'trial'],
      default: 'active',
      required: true
    },
    publicKey: {
      type: String
    },
    keyId: {
      type: String,
      sparse: true,
      unique: true,
      index: true
    }
  },
  {
    timestamps: true
  }
);

const OrganizationModel =
  mongoose.models.Organization ||
  mongoose.model<IOrganizationDocument>('Organization', OrganizationSchema);

/**
 * Adapter conforming Mongoose OrganizationModel cleanly to IMongooseOrganizationModel
 * for MongoPublicKeyRepository.
 */
export const mongooseOrganizationModelAdapter: IMongooseOrganizationModel = {
  async findOne(query: { keyId: string }): Promise<ITenantKeyDocumentLike | null> {
    return (await OrganizationModel.findOne(query).exec()) as ITenantKeyDocumentLike | null;
  }
};

export default OrganizationModel;
