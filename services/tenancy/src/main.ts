import { bootstrapMicroservice } from './bootstrap-microservice';
import { TENANCY_BOOTSTRAP_OPTIONS } from './tenancy-microservice-options';
import { TenancyModule } from './tenancy.module';

// Every value lives in TENANCY_BOOTSTRAP_OPTIONS, which the spec asserts on directly. Nothing is
// configured here, so nothing here can drift away from what is tested.
void bootstrapMicroservice(TenancyModule, TENANCY_BOOTSTRAP_OPTIONS);
