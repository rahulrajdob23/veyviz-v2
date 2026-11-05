import {Controller,Module} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {MongooseModule} from '@nestjs/mongoose';
import {POLICY_LOCATION_COMMANDS} from '@veyviz/contracts/dist/policy-location-v1';
import {PolicyLocationService} from '../services/policy-location.service';
import {POLICY_LOCATION_HEAD,POLICY_LOCATION_REVISION,PolicyLocationHeadSchema,PolicyLocationRevisionSchema} from '../models/policy-location.model';
import {CameraEntity,CameraSchema} from '../models/camera.model';
import {CameraCalibrationEntity,CameraCalibrationSchema} from '../models/camera-calibration.model';
import {SiteEntity,SiteSchema} from '../models/site.model';
import {DrawingGeometryRevisionEntity,DrawingGeometryRevisionSchema,DrawingRuleRevisionEntity,DrawingRuleRevisionSchema,MeasurementBindingRevisionEntity,MeasurementBindingRevisionSchema} from '../models/drawing-revisions.model';

@Controller()
export class PolicyLocationOwnerController{
  constructor(private readonly owner:PolicyLocationService){}
  @MessagePattern({cmd:POLICY_LOCATION_COMMANDS.save})
  save(@Payload() input:unknown){return this.owner.save(input);}
  @MessagePattern({cmd:POLICY_LOCATION_COMMANDS.read})
  read(@Payload() input:unknown){return this.owner.read(input);}
  @MessagePattern({cmd:POLICY_LOCATION_COMMANDS.current})
  current(@Payload() input:unknown){return this.owner.current(input);}
  @MessagePattern({cmd:POLICY_LOCATION_COMMANDS.verify})
  verify(@Payload() input:unknown){return this.owner.verifyPublishedMembership(input);}
}

/** Root registers this module together with both new collection purge/authority entries. */
@Module({imports:[MongooseModule.forFeature([{name:POLICY_LOCATION_HEAD,schema:PolicyLocationHeadSchema},{name:POLICY_LOCATION_REVISION,schema:PolicyLocationRevisionSchema},
  {name:CameraEntity.name,schema:CameraSchema},{name:CameraCalibrationEntity.name,schema:CameraCalibrationSchema},{name:SiteEntity.name,schema:SiteSchema},
  {name:DrawingGeometryRevisionEntity.name,schema:DrawingGeometryRevisionSchema},{name:DrawingRuleRevisionEntity.name,schema:DrawingRuleRevisionSchema},
  {name:MeasurementBindingRevisionEntity.name,schema:MeasurementBindingRevisionSchema}])],
  controllers:[PolicyLocationOwnerController],providers:[PolicyLocationService],exports:[PolicyLocationService,MongooseModule]})
export class PolicyLocationModule{}
