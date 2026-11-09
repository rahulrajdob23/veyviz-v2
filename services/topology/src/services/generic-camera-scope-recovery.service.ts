import {Injectable,Logger,type OnModuleDestroy,type OnModuleInit} from '@nestjs/common';
import {InjectModel} from '@nestjs/mongoose';
import {Types,type Model} from 'mongoose';
import {GenericCameraScopeTenantGuardEntity,GenericCameraScopeCommandEntity} from '../models/generic-camera-scope.model';
import {GenericCameraScopeCommandService} from './generic-camera-scope-command.service';
import {GenericCameraAuthorityClient} from './generic-camera-authority.client';

/** Existing-owner recovery: one startup snapshot, then bounded terminal-outbox polling only. */
@Injectable()
export class GenericCameraScopeRecovery implements OnModuleInit,OnModuleDestroy {
  private readonly logger=new Logger(GenericCameraScopeRecovery.name);
  private stopped=false;private timer?:ReturnType<typeof setTimeout>;
  private cursor?:{sequence:number;id:string};
  private startupPending:Array<{tenantId:string;commandId:string}>=[];
  constructor(private readonly owner:GenericCameraScopeCommandService,private readonly remote:GenericCameraAuthorityClient,
    @InjectModel(GenericCameraScopeTenantGuardEntity.name) private readonly guards:Model<GenericCameraScopeTenantGuardEntity>,
    @InjectModel(GenericCameraScopeCommandEntity.name) private readonly commands:Model<GenericCameraScopeCommandEntity>){}
  async onModuleInit(){
    await Promise.all([this.guards.init(),this.commands.init()]);
    // Capture before the service accepts RPCs; failure leaves startup unavailable, not a later moving selection.
    const selected=await this.captureStartup();void this.start(selected);
  }
  onModuleDestroy(){this.stopped=true;if(this.timer)clearTimeout(this.timer);}
  private async start(selected:Array<{tenantId:string;commandId:string}>){
    this.startupPending=selected;this.schedule(0);
  }
  private async captureStartup(){
    const session=await this.guards.db.startSession();try{
      let selected:Array<{tenantId:string;commandId:string}>=[];
      const result=await session.withTransaction(async()=>{
        selected=[];let cursor:{activeCommandId:string;tenantId:string}|undefined;
        for(;;){
          const tail=cursor?{$or:[{activeCommandId:{$gt:cursor.activeCommandId}},{activeCommandId:cursor.activeCommandId,tenantId:{$gt:cursor.tenantId}}]}:{};
          const rows=await this.guards.find({activeCommandId:{$exists:true},...tail}).sort({activeCommandId:1,tenantId:1})
            .hint({activeCommandId:1,tenantId:1}).limit(101).session(session).lean().exec();
          for(const row of rows){if(typeof row.tenantId!=='string'||!row.tenantId||typeof row.activeCommandId!=='string'||!row.activeCommandId)throw new Error('invalid guard');
            selected.push({tenantId:row.tenantId,commandId:row.activeCommandId});if(selected.length>5000)throw new Error('startup cohort bound');}
          if(rows.length<101)break;const last=rows[rows.length-1];cursor={activeCommandId:last.activeCommandId!,tenantId:last.tenantId};
        }
        return {active:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.active)throw new Error('startup snapshot unavailable');return selected;
    }finally{await session.endSession();}
  }
  private schedule(delay:number){if(this.stopped)return;this.timer=setTimeout(()=>void this.poll(),delay);this.timer.unref?.();}
  private async poll(){
    let more=false;try{
      const startup=this.startupPending.splice(0,16);
      for(const item of startup){if(this.stopped){this.startupPending.push(item);continue;}
        try{await this.owner.recoverSelectedAtPassStart(item.tenantId,item.commandId,this.remote);}catch{this.startupPending.push(item);this.logger.warn('Generic camera startup recovery retained an unresolved command');}}
      const cursor=this.cursor,tail=cursor?{$or:[{confirmationOutboxSeq:{$gt:cursor.sequence}},
        {confirmationOutboxSeq:cursor.sequence,_id:{$gt:new Types.ObjectId(cursor.id)}}]}:{};
      const rows=await this.commands.find({confirmationStatus:'pending',...tail}).sort({confirmationOutboxSeq:1,_id:1})
        .hint({confirmationStatus:1,confirmationOutboxSeq:1,_id:1}).limit(16).lean().exec();
      for(const row of rows){if(this.stopped)break;try{await this.owner.recover(row.tenantId,row.commandId,this.remote);}catch{this.logger.warn('Generic camera confirmation remains pending');}}
      const last=rows.at(-1);more=rows.length===16;
      this.cursor=more&&last&&Number.isSafeInteger(last.confirmationOutboxSeq)?{sequence:last.confirmationOutboxSeq!,id:String(last._id)}:undefined;
    }catch{this.cursor=undefined;this.logger.warn('Generic camera confirmation polling unavailable');}
    this.schedule(more?50:5000);
  }
}