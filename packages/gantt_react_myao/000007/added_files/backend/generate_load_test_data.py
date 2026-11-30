"""
負荷テスト用データ生成スクリプト
"""
import random
from datetime import datetime, timedelta
from database import SessionLocal, init_db
from models import Task as TaskModel
from services.occurrences import sync_all

def generate_data(num_tasks: int = 3000):
    """
    指定された件数のランダムなタスクを生成し、データベースに挿入する。
    """
    db = SessionLocal()
    try:
        now = datetime.now()
        today_str = now.strftime("%Y-%m-%d 00:00:00")
        
        # プロジェクトをいくつか作成
        projects = []
        for i in range(10):
            p = TaskModel(
                text=f"負荷テストプロジェクト {i+1}",
                start_date=(now - timedelta(days=10)).strftime("%Y-%m-%d 00:00:00"),
                end_date=(now + timedelta(days=50)).strftime("%Y-%m-%d 00:00:00"),
                duration=60,
                progress=0.0,
                parent=0,
                kind_task=2, # project
                sortorder=i,
                created_at=today_str,
                updated_at=today_str
            )
            db.add(p)
            db.flush() # ID確定のためにflush
            projects.append(p.id)
        
        # タスクを生成
        for i in range(num_tasks - 10):
            parent_id = random.choice(projects) if projects else 0
            days_offset = random.randint(-5, 30)
            duration = random.randint(1, 14)
            start_date = now + timedelta(days=days_offset)
            end_date = start_date + timedelta(days=duration)
            
            t = TaskModel(
                text=f"ランダムタスク {i+1}",
                start_date=start_date.strftime("%Y-%m-%d 00:00:00"),
                end_date=end_date.strftime("%Y-%m-%d 00:00:00"),
                duration=duration,
                progress=random.random(),
                parent=parent_id,
                kind_task=1, # task
                sortorder=i + 10,
                created_at=today_str,
                updated_at=today_str
            )
            db.add(t)
            
            # 大量データなので、定期的にcommit
            if i % 500 == 0:
                db.commit()
                
        sync_all(db)  # 親子の関係（オカレンス）を tasks.parent に合わせて作る
        db.commit()
        print(f"Successfully generated {num_tasks} tasks.")
        
    except Exception as e:
        db.rollback()
        print(f"Error generating data: {e}")
        raise e
    finally:
        db.close()

if __name__ == "__main__":
    init_db()
    generate_data(3000)
