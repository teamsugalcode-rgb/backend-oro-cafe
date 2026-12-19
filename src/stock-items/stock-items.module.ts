import { Module } from '@nestjs/common';
import { StockItemsService } from './stock-items.service';
import { StockItemsController } from './stock-items.controller';
import { StockLedgerService } from './stock-ledger.service';

@Module({
  controllers: [StockItemsController],
  providers: [StockItemsService, StockLedgerService],
  exports: [StockItemsService, StockLedgerService],
})
export class StockItemsModule {}
