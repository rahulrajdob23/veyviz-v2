import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'iam_permissions', versionKey: false, timestamps: true })
export class IamPermissionEntity {
  @Prop({ required: true, unique: true, index: true })
  key!: string;

  @Prop({ index: true })
  service?: string;

  @Prop({ index: true })
  resource?: string;

  @Prop()
  description?: string;

  @Prop()
  resourceType?: string;

  @Prop()
  action?: string;
}


export const IamPermissionSchema = SchemaFactory.createForClass(IamPermissionEntity);

IamPermissionSchema.index({ service: 1, resource: 1, action: 1 });
